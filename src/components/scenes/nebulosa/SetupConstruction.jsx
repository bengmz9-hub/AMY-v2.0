import { useEffect, useRef, useState } from 'react';
import { GEAR_DATA } from '@/data/gearData.js';
import './SetupConstruction.css';

// SETUP screen (design D2b approved by the user, 29-nov-2026). Gear values come
// verbatim from gearData.js; "Sensibilidad" is a setting, not hardware, and is
// left out by the user's decision. Renders were generated for this screen
// (no brand logos, no people) and live in public/assets/images/setup/.
const asset = path => `${import.meta.env.BASE_URL}assets/images/${path}`;
const SCENE = asset('setup/scene-d2.webp');
const ITEMS = [
  { name: 'Ratón', id: 'raton', accent: 'cyan', render: 'mouse' },
  { name: 'Monitor', id: 'monitor', accent: 'violet', render: 'monitor' },
  { name: 'Teclado', id: 'teclado', accent: 'magenta', render: 'keyboard' },
  { name: 'Auriculares', id: 'auriculares', accent: 'violet', render: 'headphones' },
  { name: 'Micrófono', id: 'microfono', accent: 'cyan', render: 'microphone' },
  { name: 'Tarjeta Gráfica', id: 'gpu', accent: 'magenta', render: 'gpu' },
  { name: 'Caja PC', id: 'caja', accent: 'violet', render: 'pc-case' },
  { name: 'Procesador', id: 'procesador', accent: 'cyan', render: 'cpu' },
  { name: 'Memoria RAM', id: 'ram', accent: 'magenta', render: 'ram' },
  { name: 'Disco Duro', id: 'disco', accent: 'green', render: 'ssd' },
].map(meta => {
  const gear = GEAR_DATA.find(item => item.name === meta.name);
  return { ...meta, cat: gear.cat, value: gear.value, spec: gear.spec,
    status: gear.status ? gear.status.replace(/^✓\s*/, '') : '', src: asset(`setup/${meta.render}.webp`) };
});
const GROUPS = [
  { cat: 'perifericos', label: '01 · Periféricos' },
  { cat: 'pc', label: '02 · Componentes PC' },
];
const category = item => (item.cat === 'perifericos' ? 'Periféricos' : 'Componentes PC');

// Keep each " | " segment together so no line starts with "|" or leaves a lonely word.
function Spec({ text }) {
  const parts = text.split(' | ');
  // The space between segments sits outside the nowrap spans (a trailing space inside an inline-block collapses).
  return parts.map((part, index) => (
    <span key={part}><span className="setup-spec__seg">{part}{index < parts.length - 1 && <span className="setup-spec__sep"> |</span>}</span>{index < parts.length - 1 && ' '}</span>
  ));
}

function Status({ status }) {
  if (!status) return null;
  return <span className={`hw-status hw-status--${status === 'Main actual' ? 'main' : 'use'}`}><span className="hw-status__dot" aria-hidden="true" />{status}</span>;
}

export default function SetupConstruction() {
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(null);
  const [detail, setDetail] = useState(null);
  const [slide, setSlide] = useState(1);
  const dialog = useRef(null), opener = useRef(null), lower = useRef(null), lastShown = useRef(null);
  const active = ITEMS.find(item => item.id === (hovered ?? focused)) || null;
  // The last item stays mounted while its layer fades out, so leaving a card crossfades back to the PC.
  if (active) lastShown.current = active;
  const shown = active || lastShown.current;

  useEffect(() => {
    const element = dialog.current;
    if (!element || !detail) return undefined;
    const root = document.documentElement, previous = root.style.overflow;
    // Locks the page while the detail is open (also pauses useScreenSteps, which checks it).
    root.style.overflow = 'hidden';
    if (!element.open) element.showModal();
    return () => { root.style.overflow = previous; };
  }, [detail]);

  function closeDetail() {
    if (dialog.current?.open) dialog.current.close();
  }

  function onDialogClose() {
    setDetail(null);
    opener.current?.focus({ preventScroll: true });
  }

  function onLowerBlur(event) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
  }

  function step(direction) {
    const scroller = lower.current;
    if (scroller) scroller.scrollBy({ left: direction * (scroller.clientWidth + 10), behavior: 'smooth' });
  }

  function onLowerScroll(event) {
    const scroller = event.currentTarget;
    setSlide(Math.min(ITEMS.length, Math.max(1, Math.round(scroller.scrollLeft / (scroller.clientWidth || 1)) + 1)));
  }

  return <div className="setup-d2b">
    <section className="setup-hero" data-recomposition-frame aria-label="AMY y su estación de directo">
      <div className="setup-hero__amy">
        <div className="setup-hero__glow" aria-hidden="true" />
        <img src={asset('amy/amy-cutout.webp')} alt="Retrato de AMY con gafas futuristas" className="setup-hero__amy-img" width="1915" height="821" decoding="async" />
      </div>

      <div className="setup-hero__copy">
        <p className="setup-hero__overline">Estación de stream Valorant</p>
        <h2 className="setup-hero__title" id="amy-about-heading">
          <span className="setup-hero__display" data-recomposition-title>SETUP</span>
          <span className="setup-hero__sub">de AMY</span>
        </h2>
        <p className="setup-hero__lead">El equipo con el que AMY juega y hace directo.</p>
      </div>

      <div className={`setup-stage${active ? ' is-item-active' : ''}`} data-accent={shown?.accent || 'default'}>
        <div className="setup-stage__layer setup-stage__layer--default">
          <img src={SCENE} alt="Escena 3D del PC montado y estación de stream de Valorant" className="setup-stage__img setup-stage__img--default" width="1376" height="768" decoding="async" />
        </div>
        <div className="setup-stage__layer setup-stage__layer--item" aria-hidden={!active} aria-live="polite">
          {shown && <>
            <img src={shown.src} alt={`Render 3D de ${shown.name}: ${shown.value}`} className="setup-stage__img setup-stage__img--item" width="1376" height="768" decoding="async" />
            <p className="setup-stage__caption">
              <span className="setup-stage__kicker">{category(shown)} · {shown.name}</span>
              <strong className="setup-stage__title">{shown.value}</strong>
              <span className="setup-stage__spec"><Spec text={shown.spec} /></span>
            </p>
          </>}
        </div>
      </div>
    </section>

    <section ref={lower} className="setup-lower" aria-label="Equipo de AMY: periféricos y componentes del PC"
      onMouseLeave={() => setHovered(null)} onBlur={onLowerBlur} onScroll={onLowerScroll}>
      {GROUPS.map(group => <div key={group.cat} className="setup-row">
        <div className="setup-row__head">
          <h3 className="setup-row__label">{group.label}</h3>
          <span className="setup-row__rule" aria-hidden="true" />
          <span className="setup-row__count" aria-hidden="true">05</span>
        </div>
        <div className="setup-row__grid">
          {ITEMS.filter(item => item.cat === group.cat).map(item => (
            <button key={item.id} type="button" data-recomposition-frame
              className={`hw-card hw-card--${item.accent}${active?.id === item.id ? ' is-active' : ''}`}
              aria-label={`${item.name}: ${item.value}. Ver detalle`}
              onMouseEnter={() => setHovered(item.id)} onFocus={() => setFocused(item.id)}
              onClick={event => { opener.current = event.currentTarget; setDetail(item); }}>
              <span className="hw-card__media">
                {item.status && <span className="hw-card__status-pin"><Status status={item.status} /></span>}
                <img src={item.src} alt="" className="hw-card__img" width="1376" height="768" decoding="async" />
              </span>
              <span className="hw-card__info">
                <span className="hw-card__part">{item.name}</span>
                <strong className="hw-card__val">{item.value}</strong>
                <span className="hw-card__spec"><Spec text={item.spec} /></span>
              </span>
            </button>
          ))}
        </div>
      </div>)}
    </section>

    <div className="setup-mobile-nav">
      <button type="button" className="setup-mobile-nav__btn" onClick={() => step(-1)} aria-label="Pieza anterior">←</button>
      <span className="setup-mobile-nav__status" aria-live="polite">{slide} / {ITEMS.length}</span>
      <button type="button" className="setup-mobile-nav__btn" onClick={() => step(1)} aria-label="Siguiente pieza">→</button>
    </div>

    {detail && <dialog ref={dialog} className={`setup-detail setup-detail--${detail.accent}`} aria-labelledby="setup-detail-title"
      onClose={onDialogClose} onClick={event => { if (event.target === dialog.current) closeDetail(); }}>
      <div className="setup-detail__panel">
        <div className="setup-detail__head">
          <span className="setup-detail__kicker">{category(detail)} · {detail.name}</span>
          <button type="button" className="setup-detail__close" onClick={closeDetail} aria-label={`Cerrar detalle de ${detail.value}`}><span aria-hidden="true">×</span></button>
        </div>
        <div className="setup-detail__stage">
          <img src={detail.src} alt={`Render 3D de ${detail.name}: ${detail.value}`} className="setup-detail__img" width="1376" height="768" decoding="async" />
        </div>
        <div className="setup-detail__title-row">
          <h3 id="setup-detail-title" className="setup-detail__title">{detail.value}</h3>
          <Status status={detail.status} />
        </div>
        <p className="setup-detail__label">{detail.name}</p>
        <div className="setup-detail__spec">
          <span className="setup-detail__spec-kicker">Especificaciones</span>
          <p className="setup-detail__spec-text"><Spec text={detail.spec} /></p>
        </div>
      </div>
    </dialog>}
  </div>;
}
