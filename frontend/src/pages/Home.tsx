import { ArrowDownToLine, ArrowRight, Check, HardDrive, Monitor, RotateCcw, ShieldCheck, Smartphone, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'
import { PairPanel } from './Pair'

const features = [
  { Icon: Zap, title: 'Direct by design', text: 'File data travels between devices over WebRTC.' },
  { Icon: RotateCcw, title: 'Pick up where you left off', text: 'Reconnect from the last verified checkpoint.' },
  { Icon: HardDrive, title: 'Built for large files', text: 'Compatible browsers write incrementally to disk.' },
  { Icon: ShieldCheck, title: 'Verified on arrival', text: 'Every completed file is checked with SHA‑256.' },
]

export function Home() {
  return <main className="landing shell">
    <section className="hero">
      <div className="hero-copy">
        <div className="hero-label"><span className="status-dot" /> PEER-TO-PEER FILE SHARING</div>
        <h1>Files in motion.<br /><span>Devices connected.</span></h1>
        <p>Send files straight to another device. FlowDrop keeps transfers private, verifies every file, and picks up where you left off.</p>
        <div className="hero-buttons">
          <a className="button primary" href="#transfer">Send files <ArrowRight size={17} /></a>
          <Link className="button secondary" to="/receive"><ArrowDownToLine size={17} /> Receive files</Link>
        </div>
        <p className="microcopy"><Check size={15} /> No account needed <span></span> No cloud file storage</p>
      </div>
      <div className="topology" aria-label="File data flows between the sender and receiver">
        <div className="topology-header"><span><span className="status-dot" /> TRANSFER PATH</span><ShieldCheck size={17} /></div>
        <div className="topology-path">
          <div className="device"><div className="device-icon"><Monitor size={31}/></div><strong>Sender</strong><span>Source device</span></div>
          <div className="path"><div className="packet"><Zap size={19} /></div></div>
          <div className="device"><div className="device-icon recipient"><Smartphone size={29}/></div><strong>Receiver</strong><span>Destination device</span></div>
        </div>
        <div className="topology-footer"><ShieldCheck size={15} /> Encrypted DataChannel</div>
      </div>
    </section>
    <section className="workspace" id="transfer">
      <div className="workspace-copy">
        <span className="eyebrow">DIRECT. SECURE. UNINTERRUPTED.</span>
        <h2>Ready when<br />you are.</h2>
        <p>Create a room and share the code, link, or QR. Once the receiving device joins, you approve the connection.</p>
        <Link className="text-link" to="/recovery"><RotateCcw size={15} /> Resume an interrupted transfer</Link>
      </div>
      <PairPanel mode="send" />
    </section>
    <section className="feature-grid" aria-label="FlowDrop features">
      {features.map(({ Icon, title, text }) => <article key={title}><span className="feature-icon"><Icon size={19}/></span><h3>{title}</h3><p>{text}</p></article>)}
    </section>
  </main>
}
