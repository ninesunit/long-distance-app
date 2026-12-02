// ld-net: the Long Distance network sidecar.
//
// It embeds a Tailscale node (tsnet, userspace networking) so the desktop app
// can reach the partner's computer through any router or NAT without the user
// installing the Tailscale app, without admin rights, and without a browser.
//
// The Electron main process talks to it over three local channels:
//
//   - stdout: one JSON object per line describing state changes
//   - inbound:  tailnet :<listen>  ->  127.0.0.1:<forward>   (partner reaches us)
//   - outbound: 127.0.0.1:<dial>   ->  tailnet host:port     (we reach partner)
//     The app opens a TCP connection to the dial port and writes a single line
//     "host:port\n"; everything after that line is piped to the tailnet peer.
//
// The auth key is passed through the LD_TS_AUTHKEY environment variable so it
// never shows up in a process listing. Once the node has logged in its state is
// persisted in --dir and the key is no longer needed.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/tsnet"
)

var (
	stdoutMu sync.Mutex
)

func emit(v map[string]any) {
	stdoutMu.Lock()
	defer stdoutMu.Unlock()
	b, _ := json.Marshal(v)
	os.Stdout.Write(append(b, '\n'))
}

func main() {
	dir := flag.String("dir", "", "state directory")
	hostname := flag.String("hostname", "", "tailnet hostname for this device")
	tags := flag.String("tags", "", "comma separated tags to advertise (needed for OAuth client secrets)")
	listenPort := flag.Int("listen", 47800, "tailnet port to accept partner connections on")
	forward := flag.String("forward", "", "local address inbound tailnet connections are forwarded to")
	dialAddr := flag.String("dial", "127.0.0.1:0", "local address for outbound dial proxy")
	controlURL := flag.String("control", "", "optional custom control server (e.g. headscale)")
	flag.Parse()

	// tsnet logs are verbose; keep them on stderr so stdout stays a clean protocol.
	log.SetOutput(os.Stderr)

	if *dir == "" || *hostname == "" || *forward == "" {
		emit(map[string]any{"type": "fatal", "error": "missing --dir, --hostname or --forward"})
		os.Exit(2)
	}

	srv := &tsnet.Server{
		Dir:        *dir,
		Hostname:   *hostname,
		AuthKey:    os.Getenv("LD_TS_AUTHKEY"),
		Ephemeral:  false,
		ControlURL: *controlURL,
		Logf:       func(format string, args ...any) { log.Printf(format, args...) },
		UserLogf: func(format string, args ...any) {
			msg := fmt.Sprintf(format, args...)
			// Surface the interactive login URL (only used when no auth key is set).
			if i := strings.Index(msg, "https://login.tailscale.com/"); i >= 0 {
				url := strings.Fields(msg[i:])[0]
				emit(map[string]any{"type": "login", "url": url})
			}
			log.Print(msg)
		},
	}
	if *tags != "" {
		srv.AdvertiseTags = strings.Split(*tags, ",")
	}

	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()

	// Exit if the parent app goes away (stdin closes).
	go func() {
		io.Copy(io.Discard, os.Stdin)
		cancel()
	}()

	emit(map[string]any{"type": "state", "state": "starting"})

	if err := srv.Start(); err != nil {
		emit(map[string]any{"type": "fatal", "error": err.Error()})
		os.Exit(1)
	}
	defer srv.Close()

	lc, err := srv.LocalClient()
	if err != nil {
		emit(map[string]any{"type": "fatal", "error": err.Error()})
		os.Exit(1)
	}

	// Watch backend state and report it.
	go watchState(ctx, srv)

	// Outbound dial proxy.
	dl, err := net.Listen("tcp", *dialAddr)
	if err != nil {
		emit(map[string]any{"type": "fatal", "error": "dial proxy: " + err.Error()})
		os.Exit(1)
	}
	emit(map[string]any{"type": "dialproxy", "addr": dl.Addr().String()})
	go serveDialProxy(ctx, srv, dl)

	// Wait until the node is up before listening on the tailnet.
	upCtx, upCancel := context.WithTimeout(ctx, 10*time.Minute)
	status, err := srv.Up(upCtx)
	upCancel()
	if err != nil {
		emit(map[string]any{"type": "fatal", "error": "could not connect to tailnet: " + err.Error()})
		os.Exit(1)
	}
	ip := ""
	if len(status.TailscaleIPs) > 0 {
		ip = status.TailscaleIPs[0].String()
	}
	dns := ""
	if status.Self != nil {
		dns = strings.TrimSuffix(status.Self.DNSName, ".")
	}
	emit(map[string]any{"type": "up", "ip": ip, "dns": dns, "hostname": *hostname})

	ln, err := srv.Listen("tcp", fmt.Sprintf(":%d", *listenPort))
	if err != nil {
		emit(map[string]any{"type": "fatal", "error": "listen: " + err.Error()})
		os.Exit(1)
	}
	go serveInbound(ctx, ln, *forward)

	// Periodically report which peers are online so the app can show
	// "partner reachable" even before a session is established.
	go func() {
		t := time.NewTicker(5 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				st, err := lc.Status(ctx)
				if err != nil {
					continue
				}
				peers := []map[string]any{}
				for _, p := range st.Peer {
					name := strings.Split(strings.TrimSuffix(p.DNSName, "."), ".")[0]
					peers = append(peers, map[string]any{
						"name":   name,
						"online": p.Online,
						"direct": p.CurAddr != "",
					})
				}
				emit(map[string]any{"type": "peers", "peers": peers})
			}
		}
	}()

	<-ctx.Done()
	emit(map[string]any{"type": "state", "state": "stopped"})
}

func watchState(ctx context.Context, srv *tsnet.Server) {
	lc, err := srv.LocalClient()
	if err != nil {
		return
	}
	for ctx.Err() == nil {
		w, err := lc.WatchIPNBus(ctx, ipn.NotifyInitialState)
		if err != nil {
			time.Sleep(time.Second)
			continue
		}
		for {
			n, err := w.Next()
			if err != nil {
				break
			}
			if n.State != nil {
				emit(map[string]any{"type": "state", "state": strings.ToLower(n.State.String())})
			}
			if n.BrowseToURL != nil && *n.BrowseToURL != "" {
				emit(map[string]any{"type": "login", "url": *n.BrowseToURL})
			}
			if n.ErrMessage != nil && *n.ErrMessage != "" {
				emit(map[string]any{"type": "error", "error": *n.ErrMessage})
			}
		}
		w.Close()
	}
}

func serveInbound(ctx context.Context, ln net.Listener, forward string) {
	for {
		c, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			time.Sleep(100 * time.Millisecond)
			continue
		}
		go func(c net.Conn) {
			defer c.Close()
			var d net.Dialer
			l, err := d.DialContext(ctx, "tcp", forward)
			if err != nil {
				return
			}
			defer l.Close()
			pipe(c, l)
		}(c)
	}
}

func serveDialProxy(ctx context.Context, srv *tsnet.Server, ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			continue
		}
		go func(c net.Conn) {
			defer c.Close()
			// Only accept loopback clients.
			if ta, ok := c.RemoteAddr().(*net.TCPAddr); !ok || !ta.IP.IsLoopback() {
				return
			}
			c.SetReadDeadline(time.Now().Add(10 * time.Second))
			br := bufio.NewReader(c)
			line, err := br.ReadString('\n')
			if err != nil {
				return
			}
			c.SetReadDeadline(time.Time{})
			target := strings.TrimSpace(line)
			dctx, cancel := context.WithTimeout(ctx, 20*time.Second)
			r, err := srv.Dial(dctx, "tcp", target)
			cancel()
			if err != nil {
				c.Write([]byte("ERR " + err.Error() + "\n"))
				return
			}
			defer r.Close()
			c.Write([]byte("OK\n"))
			// Flush anything already buffered after the header line.
			if n := br.Buffered(); n > 0 {
				buf, _ := br.Peek(n)
				r.Write(buf)
				br.Discard(n)
			}
			pipe(c, r)
		}(c)
	}
}

func pipe(a, b net.Conn) {
	done := make(chan struct{}, 2)
	go func() { io.Copy(a, b); done <- struct{}{} }()
	go func() { io.Copy(b, a); done <- struct{}{} }()
	<-done
}
