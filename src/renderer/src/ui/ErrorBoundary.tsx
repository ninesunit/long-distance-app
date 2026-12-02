import { Component, type ReactNode } from 'react';
import { ld } from '../lib/api';

/**
 * Keeps one broken page from blanking the whole window. The error is logged,
 * and the page quietly re-mounts (up to a few times) so a one-off glitch from
 * data arriving mid-render just disappears.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode; where: string; resetKey?: any }, { err: Error | null; tries: number }> {
  state = { err: null as Error | null, tries: 0 };
  private timer: number | null = null;

  static getDerivedStateFromError(err: Error) {
    return { err };
  }

  componentDidCatch(err: Error, info: { componentStack?: string | null }) {
    try {
      ld.logError(this.props.where, `${err?.stack ?? err}\n${info?.componentStack ?? ''}`);
    } catch {}
    if (this.state.tries < 3) {
      this.timer = window.setTimeout(() => this.setState((s) => ({ err: null, tries: s.tries + 1 })), 250);
    }
  }

  componentDidUpdate(prev: { resetKey?: any }) {
    if (prev.resetKey !== this.props.resetKey && (this.state.err || this.state.tries)) this.setState({ err: null, tries: 0 });
  }

  componentWillUnmount() {
    if (this.timer) clearTimeout(this.timer);
  }

  render() {
    if (!this.state.err) return this.props.children;
    if (this.state.tries < 3) return <div className="page-loading" />;
    return (
      <div className="page-error card">
        <h3>This page hit a snag</h3>
        <p className="muted small">Nothing was lost. Try opening it again.</p>
        <button className="btn primary sm" onClick={() => this.setState({ err: null, tries: 0 })}>
          Reload page
        </button>
      </div>
    );
  }
}
