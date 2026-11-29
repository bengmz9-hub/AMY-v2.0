import React from 'react';
import { SOCIAL_LINKS } from '@/data/profile.js';

const ERROR_SOCIALS = [
  ...SOCIAL_LINKS.map(({ id, label, href }) => ({ id, label, href })),
  { id: 'kick', label: 'Kick', href: 'https://kick.com/amyjgil' },
  { id: 'starvios', label: 'Starvios', href: 'https://starvios.com/amyjgil' },
];

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[Reliability QA] Error capturado por ErrorBoundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '2rem', textAlign: 'center', color: '#ff4655', background: '#08070a', minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <h2 style={{ fontFamily: 'Rajdhani, sans-serif', textTransform: 'uppercase', letterSpacing: '2px' }}>⚠️ Interrupción en el Sistema Táctico</h2>
            <p style={{ color: '#c4b9c0', margin: '1rem 0' }}>Se ha producido un error inesperado en la interfaz.</p>
          </div>
          <button type="button" onClick={() => window.location.reload()} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '44px', minHeight: '44px', padding: '0.6rem 1.5rem', background: '#ff4655', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
            RECARGAR SISTEMA
          </button>
          <nav aria-label="Redes de AMY" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '10px', marginTop: '1.5rem', maxWidth: '520px' }}>
            {ERROR_SOCIALS.map((social) => (
              <a
                key={social.id}
                href={social.href}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${social.label} de AMY (abre en otra pestaña)`}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', minWidth: '44px', minHeight: '44px', padding: '10px 16px', border: '1px solid #c07a8b70', borderRadius: '6px', color: '#f4e7ed', background: 'rgba(255, 255, 255, 0.03)', textDecoration: 'none', fontFamily: 'Inter, system-ui, sans-serif', fontSize: '14px' }}
              >
                {social.label} <span aria-hidden="true">↗</span>
              </a>
            ))}
          </nav>
        </div>
      );
    }
    return this.props.children;
  }
}
