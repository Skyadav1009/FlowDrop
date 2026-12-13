import { ArrowUpRight, Download } from 'lucide-react'
import { PageTitle } from '../components/ui'

const project = 'https://github.com/Skyadav1009/ProgressiveExtractor'

export function SmartExtractPage() {
  return <main className="narrow wide-narrow inner-page">
    <PageTitle eyebrow="Windows desktop utility" title="FlowDrop SmartExtract"
      description="Inspect and extract large ZIP and RAR archives on your PC. Preview how much disk space each file needs before you start." />
    <article className="card prose-card">
      <h2>Safe extraction</h2>
      <p>Extract ZIP, ZIP64 and single-volume RAR files to a local folder while keeping the original archive intact. All archive data stays on your PC.</p>
      <h2>Progressive extraction</h2>
      <p>On a local NTFS drive, the Windows app can reclaim disk space from each ZIP entry after its extracted file is saved and verified. This permanently consumes portions of the source archive. The dry-run shows the estimated peak space and checks that each entry can fit.</p>
      <p>Browser-based ZIP extraction uses the browser’s storage and keeps the archive intact. Progressive reclamation uses Windows filesystem access through the desktop app.</p>
      <h2>Install on Windows</h2>
      <ol className="install-steps">
        <li>Open the latest release and download the Windows x64 ZIP under <strong>Assets</strong>.</li>
        <li>Right-click the ZIP and select <strong>Extract All</strong>.</li>
        <li>Open <strong>FlowDropSmartExtract.exe</strong> from the extracted folder and keep the <code>_internal</code> folder beside it.</li>
      </ol>
      <div className="actions">
        <a className="button primary" href={`${project}/releases/latest`}><Download size={16}/> Download latest for Windows</a>
        <a className="button secondary" href={`${project}/blob/main/docs/SMARTEXTRACT.md`}>Build instructions <ArrowUpRight size={15}/></a>
      </div>
    </article>
  </main>
}
