import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ld, bus, useCollection, useIdentity, useNow, useRecord } from '../../lib/api';
import type { CatHome } from '@shared/types';
import { play } from '../../lib/sfx';
import { ACCESSORIES, TOYS, toyDef, toyPath, accPath, type ToyCategory } from '../../lib/sprites';
import { currentNeeds, levelProgress, moodOf, petXp, DEFAULT_PET } from '../../lib/needs';
import { Bar, CatPreview, Icon, PageHeader, Segmented, rise, stagger } from '../../ui/kit';
import { ago } from '../../lib/time';
import { BREEDS, breedById } from '../../lib/coat';
import { trinketById, trinketUrl } from '../../lib/trinkets';
import { favouriteOf } from '../../lib/couple';
import type { Gift, HubPage, PetData, Toy } from '@shared/types';

const CATS: { id: ToyCategory; label: string }[] = [
  { id: 'treats', label: 'Treats' },
  { id: 'cozy', label: 'Cozy' },
  { id: 'toys', label: 'Toys' },
  { id: 'decor', label: 'Decor' },
  { id: 'chaos', label: 'Chaos' },
];

export default function CatPage(_: { arg?: any; go: (p: HubPage, a?: any) => void }) {
  const now = useNow(5000);
  const petRec = useRecord<PetData>('pet', 'main');
  const pet = petRec?.data ?? DEFAULT_PET;
  const { recs: toys } = useCollection<Toy>('toys');
  const { recs: gifts } = useCollection<Gift>('gifts');
  const ident = useIdentity();
  const shelf = useMemo(
    () => gifts.filter((g) => g.data.kind === 'trinket' && g.data.openedAt).sort((a, b) => b.data.at - a.data.at),
    [gifts]
  );
  const [hoverAcc, setHoverAcc] = useState<string | null | undefined>(undefined);
  const [cat, setCat] = useState<ToyCategory>('treats');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(pet.name);
  const [dropped, setDropped] = useState<string | null>(null);
  const catHome = useRecord<CatHome>('couple', 'cat')?.data;
  const where = !ident?.partnerId ? 'On your screen' : !catHome || catHome.home === ident.deviceId ? 'On your screen' : `With ${ident.partnerName ?? 'your partner'}`;
  const favFood = useMemo(() => {
    const f = Object.entries(pet.habits?.foods ?? {}).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
    return f && (f[1] ?? 0) >= 3 ? toyDef(f[0])?.label ?? null : null;
  }, [pet.habits]);
  const needs = currentNeeds(pet.needs, now);
  const lp = levelProgress(petXp(pet));
  const mood = moodOf(needs);
  const shown = hoverAcc === undefined ? pet.accessory : hoverAcc;
  const [hoverBreed, setHoverBreed] = useState<string | undefined>(undefined);
  const shownBreed = hoverBreed ?? pet.breed;
  const cond = pet.condition ?? { weight: 50, dirt: 10 };
  const chonk = Math.max(0, Math.min(1, (cond.weight - 62) / 28));
  const build = cond.weight >= 80 ? 'Chonky' : cond.weight >= 64 ? 'A bit round' : 'Healthy';
  const coat = cond.dirt >= 70 ? 'Filthy' : cond.dirt >= 35 ? 'Dusty' : 'Clean';
  const [bathing, setBathing] = useState(false);
  const bath = () => {
    ld.patch('pet', 'main', { bathAt: Date.now(), bathBy: ident?.deviceId }, DEFAULT_PET);
    play('splash');
    setBathing(true);
    setTimeout(() => setBathing(false), 2400);
  };
  const setBreed = (id: string) => {
    ld.patch('pet', 'main', { breed: id }, DEFAULT_PET);
    play('sparkle');
  };

  const setAcc = (id: string | null) => {
    ld.patch('pet', 'main', { accessory: id }, DEFAULT_PET);
    play('sparkle');
  };
  const drop = (kind: string) => {
    bus({ t: 'spawn-toy', kind });
    play('pop');
    setDropped(kind);
    setTimeout(() => setDropped((d) => (d === kind ? null : d)), 1200);
  };
  // only what is on this computer's desktop: the partner's things live on theirs
  const onDesk = useMemo(() => {
    const me = ident?.deviceId;
    return toys.filter((t) => !me || (t.data.screen ?? t.data.by) === me || t.data.by === 'cat').sort((a, b) => b.data.at - a.data.at);
  }, [toys, ident?.deviceId]);

  return (
    <motion.div variants={stagger} initial="hidden" animate="show">
      <PageHeader icon="cat" title="Our cat" sub="Shared between both desktops. Whatever one of you does, the other sees." />
      <div className="cat-layout">
        <motion.section className="card cat-stage" variants={rise}>
          <div className="cat-stage-bg" />
          <div className="cat-stage-cat">
            <CatPreview accessory={shown} breed={shownBreed} chonk={chonk} dirt={cond.dirt} scale={4.4 - 0.7 * chonk} />
          </div>
          <div className="cat-stage-info">
            {editing ? (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim()) ld.patch('pet', 'main', { name: name.trim().slice(0, 20) }, DEFAULT_PET);
                  setEditing(false);
                  play('success');
                }}
              >
                <input className="input" autoFocus value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
                <button className="btn sm primary">Save</button>
              </form>
            ) : (
              <button
                className="cat-name"
                onClick={() => {
                  setName(pet.name);
                  setEditing(true);
                }}
                title="Rename"
              >
                {pet.name}
                <span className="cat-name-edit">rename</span>
              </button>
            )}
            <div className="row small cat-chips">
              <span className="chip lav">{mood.label}</span>
              <span className={`chip ${where === 'On your screen' ? 'mint' : ''}`}>{where}</span>
              {favFood && <span className="chip">Loves {favFood.toLowerCase()}</span>}
              <span className="chip">born {ago(pet.born, now)}</span>
            </div>
            {ident?.partnerId && <BondBar bond={pet.bond} me={ident.deviceId} partner={ident.partnerId} partnerName={ident.partnerName ?? 'Partner'} catName={pet.name} />}
            <div className="lvl">
              <div className="lvl-badge">
                <span>LV</span>
                <b>{lp.level}</b>
              </div>
              <div className="grow">
                <div className="lvl-track">
                  <motion.i initial={{ width: 0 }} animate={{ width: `${Math.round(lp.frac * 100)}%` }} transition={{ type: 'spring', stiffness: 70, damping: 16 }} />
                </div>
                <div className="faint small">{lp.toNext} XP to level {lp.level + 1}. Feed, pet and play to grow.</div>
              </div>
            </div>
          </div>
        </motion.section>

        <motion.section className="card cat-needs" variants={rise}>
          <h3>Needs</h3>
          <Bar label="Food" value={needs.fullness} color="#ffb98f" icon="paw" />
          <Bar label="Water" value={needs.thirst} color="#9fd2f5" icon="star" />
          <Bar label="Energy" value={needs.energy} color="#ffd97d" icon="lamp" />
          <Bar label="Love" value={needs.happiness} color="#f27c9a" icon="heart" />
          <div className="quick-care">
            {(
              [
                ['sushi', 'Feed'],
                ['milk', 'Water'],
                ['pillow', 'Nap spot'],
                ['yarn', 'Play'],
              ] as const
            ).map(([k, l]) => (
              <motion.button key={k} className="care-btn" onClick={() => drop(k)} whileHover={{ y: -3 }} whileTap={{ scale: 0.93 }}>
                <img className="px" src={toyPath(k)} />
                {dropped === k ? 'Dropped' : l}
              </motion.button>
            ))}
          </div>
          <div className="cond-row">
            <div className="cond-item">
              <span className="faint small">Build</span>
              <b>{build}</b>
            </div>
            <div className="cond-item">
              <span className="faint small">Coat</span>
              <b className={coat !== 'Clean' ? 'warn' : ''}>{coat}</b>
            </div>
            <motion.button className="btn sm" onClick={bath} whileTap={{ scale: 0.94 }} disabled={bathing}>
              {bathing ? 'Splish splash' : 'Give a bath'}
            </motion.button>
          </div>
          <div className="faint small">
            {chonk > 0 ? 'Treats while it is already full make it round. Play works it off. ' : ''}
            Ears droop when it is hungry or lonely, and it looks sleepy when tired.
          </div>
        </motion.section>
      </div>

      <motion.section className="card" variants={rise}>
        <div className="row section-head">
          <h3>Coat</h3>
          <span className="muted small">Hover to preview. Changes on both desktops.</span>
        </div>
        <div className="wardrobe coats" onMouseLeave={() => setHoverBreed(undefined)}>
          {BREEDS.map((b) => {
            const on = breedById(pet.breed).id === b.id;
            return (
              <motion.button
                key={b.id}
                className={`ward-item coat-item ${on ? 'on' : ''}`}
                onMouseEnter={() => setHoverBreed(b.id)}
                onClick={() => setBreed(b.id)}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.94 }}
                title={b.desc}
              >
                <CatPreview accessory={null} breed={b.id} scale={1.6} />
                <span>{b.label}</span>
                {on && <motion.i layoutId="coat-check" className="ward-check" />}
              </motion.button>
            );
          })}
        </div>
      </motion.section>

      <motion.section className="card" variants={rise}>
        <div className="row section-head">
          <h3>Trinket shelf</h3>
          <span className="muted small">Every few hours {pet.name} finds something and brings it to you. Keep it, or send it over.</span>
        </div>
        {shelf.length ? (
          <div className="shelf">
            {shelf.map((g, i) => {
              const t = trinketById(g.data.item);
              const who = g.data.from === g.data.to ? (g.data.to === ident?.deviceId ? `found by ${pet.name}` : `${ident?.partnerName ?? 'partner'}'s, found by ${pet.name}`) : g.data.from === ident?.deviceId ? `you gave it` : `from ${ident?.partnerName ?? 'your partner'}`;
              return (
                <motion.div key={g.id} className="shelf-item" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 12) * 0.03 }} title={`${t.label}, ${who}`}>
                  <img className="px" src={trinketUrl(t, 4)} />
                  <b>{t.label}</b>
                  <span>{who}</span>
                </motion.div>
              );
            })}
          </div>
        ) : (
          <div className="faint small">Nothing yet. Leave the cat to wander and it will turn up with something.</div>
        )}
      </motion.section>

      <motion.section className="card" variants={rise}>
        <div className="row section-head">
          <h3>Wardrobe</h3>
          <span className="muted small">Hover to try on. Your partner sees the outfit change instantly.</span>
        </div>
        <div className="wardrobe" onMouseLeave={() => setHoverAcc(undefined)}>
          <motion.button
            className={`ward-item ${!pet.accessory ? 'on' : ''}`}
            onMouseEnter={() => setHoverAcc(null)}
            onClick={() => setAcc(null)}
            whileHover={{ y: -3 }}
            whileTap={{ scale: 0.94 }}
          >
            <div className="ward-none">none</div>
            <span>No outfit</span>
          </motion.button>
          {ACCESSORIES.map((a) => {
            const locked = lp.level < a.unlock;
            return (
              <motion.button
                key={a.id}
                className={`ward-item ${pet.accessory === a.id ? 'on' : ''} ${locked ? 'locked' : ''}`}
                onMouseEnter={() => !locked && setHoverAcc(a.id)}
                onClick={() => (locked ? play('error') : setAcc(a.id))}
                whileHover={locked ? {} : { y: -3 }}
                whileTap={{ scale: 0.94 }}
                title={locked ? `Unlocks at level ${a.unlock}` : a.label}
              >
                <img className="px" src={accPath(a.id)} />
                <span>{locked ? `Level ${a.unlock}` : a.label}</span>
                {pet.accessory === a.id && <motion.i layoutId="ward-check" className="ward-check" />}
              </motion.button>
            );
          })}
        </div>
      </motion.section>

      <motion.section className="card" variants={rise}>
        <div className="row section-head">
          <h3>Toy box</h3>
          <span className="muted small">Drop things onto your desktop. The cat walks over to use them, on both screens.</span>
          <div className="spacer" />
          <Segmented value={cat} options={CATS} onChange={setCat} />
        </div>
        <AnimatePresence mode="wait">
          <motion.div key={cat} className="toybox" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
            {TOYS.filter((t) => t.cat === cat).map((t, i) => (
              <motion.button
                key={t.kind}
                className="toy-card"
                onClick={() => drop(t.kind)}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: i * 0.04 }}
                whileHover={{ y: -4 }}
                whileTap={{ scale: 0.95 }}
              >
                <motion.img className="px" src={toyPath(t.kind)} animate={dropped === t.kind ? { y: [0, -16, 0], rotate: [0, 10, 0] } : {}} />
                <b>{t.label}</b>
                <span>{t.desc}</span>
                <em>{dropped === t.kind ? 'On your desktop' : 'Drop on desktop'}</em>
              </motion.button>
            ))}
          </motion.div>
        </AnimatePresence>

        <div className="on-desk">
          <div className="row">
            <b>On the desktop</b>
            <span className="faint small">{onDesk.length ? 'Drag them around on the desktop. Right-click one to remove it.' : 'Nothing yet.'}</span>
            <div className="spacer" />
            {onDesk.length > 0 && (
              <button
                className="btn sm ghost"
                onClick={() => {
                  onDesk.forEach((t) => ld.del('toys', t.id));
                  play('whoosh');
                }}
              >
                Clear all
              </button>
            )}
          </div>
          <div className="desk-list">
            <AnimatePresence>
              {onDesk.map((t) => (
                <motion.div key={t.id} className="desk-chip" layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}>
                  <img className="px" src={toyPath(t.data.kind)} />
                  <span>{toyDef(t.data.kind)?.label ?? t.data.kind}</span>
                  <button
                    className={`pin ${t.data.permanent ? 'on' : ''}`}
                    title={t.data.permanent ? 'Pinned: never used up' : 'Pin it so it stays forever'}
                    onClick={() => {
                      ld.patch('toys', t.id, { permanent: !t.data.permanent });
                      play(t.data.permanent ? 'toggleOff' : 'toggleOn');
                    }}
                  >
                    <Icon name="star" size={12} />
                  </button>
                  <button className="x" onClick={() => ld.del('toys', t.id)} title="Remove">
                    <svg viewBox="0 0 10 10">
                      <path d="M2 2l6 6M8 2l-6 6" />
                    </svg>
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </motion.section>
    </motion.div>
  );
}

/** Tug of war for the cat's heart: who has been looking after it more lately. */
function BondBar({ bond, me, partner, partnerName, catName }: { bond?: Record<string, number>; me: string; partner: string; partnerName: string; catName: string }) {
  const a = bond?.[me] ?? 0;
  const b = bond?.[partner] ?? 0;
  const share = a + b > 0 ? a / (a + b) : 0.5;
  const fav = favouriteOf(bond, me, partner);
  return (
    <div className="bond" title="Feeding, petting, baths, playing and taps all count. Points fade over a couple of weeks.">
      <div className="bond-names">
        <span className={fav === me ? 'fav' : ''}>
          {fav === me && <img className="px" src={accPath('crown')} />}You
        </span>
        <b>{fav ? `${catName}'s favourite` : a + b < 10 ? 'Who will it love more?' : 'Neck and neck'}</b>
        <span className={fav === partner ? 'fav' : ''}>
          {partnerName}
          {fav === partner && <img className="px" src={accPath('crown')} />}
        </span>
      </div>
      <div className="bond-track">
        <motion.i className="bond-me" initial={false} animate={{ width: `${share * 100}%` }} transition={{ type: 'spring', stiffness: 80, damping: 16 }} />
        <motion.span className="bond-knot" initial={false} animate={{ left: `${share * 100}%` }} transition={{ type: 'spring', stiffness: 80, damping: 16 }} />
      </div>
    </div>
  );
}
