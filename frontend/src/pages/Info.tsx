import { Link } from 'react-router-dom'
import { PageTitle } from '../components/ui'

const faqs = [
  ['How do I pair two devices?', 'Start a room on the sender. On the receiving device, enter the six-digit code or open the invitation link. Compare the pairing ID before approving the receiver.'],
  ['What happens if the connection drops?', 'Keep both devices on the room page or reopen the room from Recovery. After a reload, the sender may need to reselect the original file. The receiver checks saved data before requesting an offset.'],
  ['Where do received files go?', 'FlowDrop stages verified blocks in browser storage. When verification finishes, select Save as or Download. You can delete the staged copy from Recovery after you have checked your saved file.'],
  ['Which browsers work?', 'Use current desktop Chrome or Edge over HTTPS or localhost for the recommended experience. Receiving needs OPFS with synchronous worker access. Save as also needs the native save picker.'],
  ['Why can’t the devices connect?', 'Try the same network and check that the receiving device is still in the room. Some networks require TURN. Relay availability depends on the service configuration.'],
]

export function HelpPage() {
  return <main className="narrow wide-narrow inner-page"><PageTitle title="Help & FAQ" />
    <div className="faq">{faqs.map(([question, answer]) => <details className="card" key={question}>
      <summary>{question}</summary><p>{answer}</p></details>)}</div>
  </main>
}

export function PrivacyPage() {
  return <main className="narrow wide-narrow inner-page"><PageTitle title="Privacy & security" />
    <article className="card prose-card">
      <h2>File data</h2><p>Browsers send file contents over an encrypted WebRTC DataChannel. If the operator enables TURN and ICE selects it, the relay carries encrypted WebRTC traffic.</p>
      <h2>Room and account information</h2><p>Django stores room memberships, filenames, sizes, transfer status and reported digests. Account holders can delete their personal history entries. The operator controls metadata retention.</p>
      <h2>Device access</h2><p>Share an invitation only with the intended receiver and confirm their pairing ID. Your browser keeps room credentials and staged files between visits. Remove these from Recovery or clear this site’s data.</p>
      <h2>Integrity</h2><p>Each transfer is verified against the sender’s SHA‑256 digest. Use the same care opening a received file that you would use with any attachment.</p>
    </article>
  </main>
}

export function NotFound() {
  return <main className="narrow inner-page"><PageTitle title="Page not found" />
    <Link className="button primary" to="/">Return home</Link>
  </main>
}
