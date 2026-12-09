import type { Session } from '../../lib/types'
import { sessionTypeOf } from '../../lib/phaseLabels'
import { DOC_BIAIS_URL, DOC_FALLACIES_URL, DOC_REGLES_URL, DOC_INFO_LABEL, DOC_SUMMARY_LABEL, showPedagogyDocs } from '../../lib/docLinks'

// Chantier 122 — nudge documentaire partagé entre VoteScreen (phases
// pre_voting/voting) et AllocatingScreen (phase allocating). Les liens biais
// cognitifs / arguments fallacieux sont fixes (déjà présents dans le panneau
// Outils, ParticipantToolsButton.tsx) — on ne les recrée pas, on les répète ici.

interface DocNudgeProps {
  session: Session
}

const iconPath = (
  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
  </svg>
)

export default function DocNudge({ session }: DocNudgeProps) {
  const infoUrl    = session.doc_info_url
  const summaryUrl = session.doc_summary_url
  const collabUrl  = session.doc_collab_url

  function handleCollabClick() {
    sessionStorage.setItem('ecclesia_collab_return', `#vote/${session.join_code}`)
    if (session.join_code) {
      window.location.hash = `#collab/${session.join_code}`
    } else if (collabUrl) {
      window.open(collabUrl, '_blank', 'noopener,noreferrer')
    }
  }

  const linkClass = 'flex items-center gap-2 text-sm text-indigo-600 hover:text-indigo-800 font-medium transition-colors'

  return (
    <div className="rounded-[8px] bg-indigo-50 border border-indigo-100 p-4">
      <p className="text-xs font-semibold text-indigo-700 mb-2">📄 Profites-en pour lire la documentation</p>
      <div className="space-y-1.5">
        {infoUrl && (
          <a href={infoUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {iconPath}
            {DOC_INFO_LABEL}
          </a>
        )}
        {summaryUrl && (
          <a href={summaryUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {iconPath}
            {DOC_SUMMARY_LABEL}
          </a>
        )}
        {/* Chantier 135 — pas de document collaboratif pour une association. */}
        {!session.organization_id && (collabUrl || session.join_code) && (
          <button onClick={handleCollabClick} className={linkClass}>
            {iconPath}
            Sources collaboratives
          </button>
        )}
        {/* Chantier 155 — sans objet dans un sondage (aucun débat). */}
        {showPedagogyDocs(sessionTypeOf(session)) && (
          <>
            <a href={DOC_REGLES_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {iconPath}
              Règles du débat
            </a>
            <a href={DOC_BIAIS_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {iconPath}
              Biais cognitifs
            </a>
            <a href={DOC_FALLACIES_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {iconPath}
              Arguments fallacieux
            </a>
          </>
        )}
      </div>
    </div>
  )
}
