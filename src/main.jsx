import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'

// If a screen ever crashes, show a way back instead of a black page. Saved data is not affected.
class Guard extends React.Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e) { console.error('screen crashed:', e) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div style={{ minHeight: '100vh', background: '#000', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', fontFamily: "-apple-system,'Helvetica Neue',sans-serif" }}>
        <img src="/bpi-mark.png" alt="BPI" style={{ height: 40, marginBottom: 24 }} />
        <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>This screen stopped working</div>
        <div style={{ fontSize: 14, opacity: 0.6, marginBottom: 24 }}>Everything already saved is safe.</div>
        <button onClick={() => location.reload()} style={{ background: '#FF9F0A', border: 'none', borderRadius: 14, padding: '14px 28px', fontSize: 15, fontWeight: 700 }}>Reopen the app</button>
      </div>
    )
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Guard><App /></Guard>
  </React.StrictMode>
)
