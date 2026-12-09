import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useTable } from '../context/TableContext'
import { QUESTIONNAIRE_THEMES } from '../lib/utils'
import type { QuestionnaireResponse, SessionType } from '../lib/types'
import NotesModal from './NotesModal'
import QuestionnaireModal from './QuestionnaireModal'
import VotedAssertionsModal from './voting/VotedAssertionsModal'
import QrCodeModal from './QrCodeModal'
import ModeratorActionModal from './voting/ModeratorActionModal'
import { useSessionOrganizationName } from '../lib/organizations'
import ChangeTableModal from './voting/ChangeTableModal'
import RenamePseudoModal from './voting/RenamePseudoModal'
import FondQuadrille from './FondQuadrille'
import TableShareModal from './TableShareModal'
import { sessionTypeOf } from '../lib/phaseLabels'
import { DOC_BIAIS_URL, DOC_FALLACIES_URL, DOC_REGLES_URL, DOC_INFO_LABEL, DOC_SUMMARY_LABEL, showPedagogyDocs } from '../lib/docLinks'

type SessionDocs = {
  doc_info_url: string | null
  doc_summary_url: string | null
  doc_collab_url: string | null
  session_join_code?: string | null
  /** Chantier 155 — pas de fiches pédagogiques dans un sondage. */
  session_type?: SessionType | null
}

interface Props {
  session: SessionDocs | null
  userPseudo: string
  className?: string
}

function isComplete(r: QuestionnaireResponse | null): boolean {
  if (!r) return false
  return (
    r.theme_ideas    !== null &&
    r.debate_rating  !== null &&
    r.staff_interest !== null &&
    r.feedback       !== null &&
    QUESTIONNAIRE_THEMES.every(t => r.theme_ratings[t] !== undefined)
  )
}

export default function ParticipantToolsButton({ session, userPseudo, className = '' }: Props) {
  const { table, isModerator, effectivePhase } = useTable()
  const [panelOpen,          setPanelOpen]          = useState(false)
  const [notesOpen,          setNotesOpen]          = useState(false)
  const [questionnaireOpen,  setQuestionnaireOpen]  = useState(false)
  const [voteResultsOpen,    setVoteResultsOpen]    = useState(false)
  const [qrOpen,             setQrOpen]             = useState(false)
  // Chantier 113 — fusionne "Me déclarer modérateur" (chantier 73) et "Je
  // suis le modérateur de cette table" (chantier 110) en une seule entrée,
  // dont la modale explique les deux actions avant de choisir.
  const [moderatorActionOpen, setModeratorActionOpen] = useState(false)
  // Chantier 115 — changer de table en débat (remplace le rattachement par
  // binôme du chantier 92, qui ne déplaçait de toute façon qu'un retardataire
  // sans table, jamais un participant déjà assis).
  const [changeTableOpen,    setChangeTableOpen]    = useState(false)
  // Chantier 93 — changer son nom en cours de séance.
  const [renameOpen,         setRenameOpen]         = useState(false)
  // Chantier 162a — partager une source avec sa table.
  const [shareOpen,          setShareOpen]          = useState(false)
  const [savedResponse,      setSavedResponse]      = useState<QuestionnaireResponse | null>(null)
  const [checkDone,          setCheckDone]          = useState(false)

  useEffect(() => {
    supabase
      .from('questionnaire_responses')
      .select('*')
      .eq('table_id', table.id)
      .maybeSingle()
      .then(({ data }) => {
        setSavedResponse(data as QuestionnaireResponse | null)
        setCheckDone(true)
      })
  }, [table.id])

  function openVoteResults() {
    setPanelOpen(false)
    setVoteResultsOpen(true)
  }

  function refetchQuestionnaire() {
    supabase
      .from('questionnaire_responses')
      .select('*')
      .eq('table_id', table.id)
      .maybeSingle()
      .then(({ data }) => setSavedResponse(data as QuestionnaireResponse | null))
  }

  const done = checkDone && isComplete(savedResponse)
  // Chantier 135 — séance d'association : ni questionnaire Ecclesia, ni
  // document collaboratif, ni vote, et une seule table.
  const orgName = useSessionOrganizationName(table.session_id)

  const { doc_info_url, doc_summary_url, doc_collab_url, session_join_code } = session ?? {}
  const infoUrl    = doc_info_url ?? null
  const summaryUrl = doc_summary_url ?? null
  // Chantier 135 — pas de document collaboratif dans une séance d'association.
  const hasCollab  = !orgName && (!!session_join_code || !!doc_collab_url)
  const showPedagogy = showPedagogyDocs(sessionTypeOf(session))
  // Chantier 162a — le partage suppose un modérateur à qui le demander (règle du
  // chantier 152 : pas d'entrée pour ce qu'on ne peut pas faire) et un débat en
  // cours pour cette table. Le serveur refuse dans les mêmes cas.
  const canShare = !table.leaderless && (!table.session_id || effectivePhase === 'debating')

  function handleCollabClick() {
    setPanelOpen(false)
    if (session_join_code) {
      sessionStorage.setItem(`ecclesia_collab_table_${session_join_code}`, table.join_code)
      window.location.hash = `#collab/${session_join_code}`
    }
  }

  const linkClass = 'flex items-center gap-3 px-5 py-3 w-full text-left text-sm text-anthracite hover:bg-indigo-50/70 hover:text-bleu-fonce transition-colors focus:outline-none focus:bg-indigo-50/70'
  const subLinkClass = 'flex items-center gap-3 px-5 py-2.5 w-full text-left text-sm text-gray-700 hover:bg-indigo-50/70 hover:text-bleu-fonce transition-colors focus:outline-none focus:bg-indigo-50/70'

  return (
    <>
      <button onClick={() => setPanelOpen(true)} className={className}>
        Outils
      </button>

      {panelOpen && (
        <div
          className="fixed inset-0 bg-bleu-fonce/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setPanelOpen(false) }}
        >
          <div className="bg-white w-full sm:max-w-xs shadow-2xl flex max-h-[92dvh] flex-col overflow-hidden rounded-t-[12px] sm:rounded-[12px] ring-1 ring-white/10 animate-entree">

            {/* Header : bandeau marine quadrillé, comme les autres fenêtres de la page (chantier 168) */}
            <div className="relative flex items-center justify-between overflow-hidden bg-bleu-fonce px-5 py-4">
              <FondQuadrille cases={2} />
              <h2 className="relative font-sans text-lg font-bold tracking-[-0.01em] text-creme">Outils</h2>
              <button
                onClick={() => setPanelOpen(false)}
                className="relative text-creme/70 hover:text-creme transition-colors -m-1.5 p-2
                  focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair"
                aria-label="Fermer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">

            {/* Documentation */}
            <>
                <div className="pt-3 pb-1 px-5">
                  <p className="text-[11px] font-bold text-bleu-fonce/70 uppercase tracking-[0.16em]">Documentation</p>
                </div>
                {infoUrl && (
                  <a
                    href={infoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={subLinkClass}
                    onClick={() => setPanelOpen(false)}
                  >
                    <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                      stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round"
                        d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                      <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                      <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                    </svg>
                    {DOC_INFO_LABEL}
                  </a>
                )}
                {summaryUrl && (
                  <a
                    href={summaryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={subLinkClass}
                    onClick={() => setPanelOpen(false)}
                  >
                    <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                      stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round"
                        d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                      <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                      <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                    </svg>
                    {DOC_SUMMARY_LABEL}
                  </a>
                )}
                {hasCollab && (
                  session_join_code ? (
                    <button onClick={handleCollabClick} className={subLinkClass}>
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                        stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round"
                          d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                      </svg>
                      Sources collaboratives
                    </button>
                  ) : (
                    <a
                      href={doc_collab_url!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={subLinkClass}
                      onClick={() => setPanelOpen(false)}
                    >
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                        stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round"
                          d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                      </svg>
                      Document collaboratif
                    </a>
                  )
                )}
                {showPedagogy && (
                  <>
                    <a
                      href={DOC_REGLES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={subLinkClass}
                      onClick={() => setPanelOpen(false)}
                    >
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                        stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round"
                          d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                      </svg>
                      Règles du débat
                    </a>
                    <a
                      href={DOC_BIAIS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={subLinkClass}
                      onClick={() => setPanelOpen(false)}
                    >
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                        stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round"
                          d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                      </svg>
                      Biais cognitifs
                    </a>
                    <a
                      href={DOC_FALLACIES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={subLinkClass}
                      onClick={() => setPanelOpen(false)}
                    >
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                        stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round"
                          d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                        <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
                        <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
                      </svg>
                      Arguments fallacieux
                    </a>
                  </>
                )}
                <div className="mt-2 border-t border-bleu-fonce/10" />
              </>

            {/* Résultats du vote */}
            {!!table.session_id && !orgName && (
              <button onClick={openVoteResults} className={linkClass}>
                <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                  stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
                Résultats du vote
              </button>
            )}

            {/* QR code de la table (F6 — remplace l'ancien bouton "Inviter un ami") */}
            <button
              onClick={() => { setPanelOpen(false); setQrOpen(true) }}
              className={linkClass}
            >
              <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                stroke="currentColor" strokeWidth={2}>
                <rect x="3" y="3" width="7" height="7" rx="1" strokeLinecap="round" strokeLinejoin="round" />
                <rect x="14" y="3" width="7" height="7" rx="1" strokeLinecap="round" strokeLinejoin="round" />
                <rect x="3" y="14" width="7" height="7" rx="1" strokeLinecap="round" strokeLinejoin="round" />
                <line x1="14" y1="17.5" x2="21" y2="17.5" strokeLinecap="round" />
                <line x1="17.5" y1="14" x2="17.5" y2="21" strokeLinecap="round" />
              </svg>
              QR code de la table
            </button>

            {/* Chantier 162a — partager une source (lien ou source collaborative) */}
            {canShare && (
              <button
                onClick={() => { setPanelOpen(false); setShareOpen(true) }}
                className={linkClass}
              >
                <span className="w-4 text-center text-gray-400 shrink-0">🔗</span>
                Partager une source
              </button>
            )}

            {/* Notes */}
            <button
              onClick={() => { setPanelOpen(false); setNotesOpen(true) }}
              className={linkClass}
            >
              <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
              </svg>
              Mes notes
            </button>

            {/* Chantier 113 — entrée unique "Modérateur", visible dès qu'au moins
                une des deux actions (déclaration de séance / reprise de table)
                a un sens ; la modale explique et propose les deux. */}
            {(table.session_id || !isModerator) && (
              <button
                onClick={() => { setPanelOpen(false); setModeratorActionOpen(true) }}
                className={linkClass}
              >
                <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                  stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
                </svg>
                Modérateur
              </button>
            )}

            {/* Changer de table — chantier 115 */}
            {table.session_id && !orgName && (
              <button
                onClick={() => { setPanelOpen(false); setChangeTableOpen(true) }}
                className={linkClass}
              >
                <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
                Changer de table
              </button>
            )}

            {/* Questionnaire */}
            {!orgName && (
            <button
              onClick={() => { if (!done) { setPanelOpen(false); setQuestionnaireOpen(true) } }}
              disabled={done}
              title={done ? 'Questionnaire déjà rempli' : undefined}
              className={`${linkClass}${done ? ' opacity-40 cursor-not-allowed' : ''}`}
            >
              <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24"
                stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round"
                  d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
                <rect x="9" y="3" width="6" height="4" rx="1" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Questionnaire post-débat
              {done && <span className="ml-auto text-xs font-medium text-emerald-700">✓ rempli</span>}
            </button>
            )}

            {/* Chantier 93 — le nom est celui que le modérateur lit à voix haute :
                on doit pouvoir le corriger sans attendre la fin du débat.
                Chantier 116 — même modale, pour aussi faire réapparaître son
                code de rappel (régénéré, pas relu — il est haché en base). */}
            {table.session_id && (
              <button onClick={() => { setPanelOpen(false); setRenameOpen(true) }} className={linkClass}>
                <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg>
                Changer mon nom / code
              </button>
            )}

            <div className="pb-2" />
            </div>
          </div>
        </div>
      )}

      {renameOpen && table.session_id && (
        <RenamePseudoModal
          sessionId={table.session_id}
          currentPseudo={userPseudo}
          onClose={() => setRenameOpen(false)}
        />
      )}

      {shareOpen && <TableShareModal onClose={() => setShareOpen(false)} />}

      {changeTableOpen && (
        <ChangeTableModal pseudo={userPseudo} onClose={() => setChangeTableOpen(false)} />
      )}

      {qrOpen && (
        <QrCodeModal
          value={`${window.location.origin}${window.location.pathname}#table/${table.join_code}`}
          title={`Rejoindre la table ${table.join_code}`}
          onClose={() => setQrOpen(false)}
        />
      )}

      {notesOpen && (
        <NotesModal
          sessionId={table.session_id ?? undefined}
          tableId={table.session_id ? undefined : table.id}
          onClose={() => setNotesOpen(false)}
        />
      )}

      {moderatorActionOpen && (
        <ModeratorActionModal
          tableId={table.id}
          sessionId={table.session_id ?? null}
          pseudo={userPseudo}
          isModerator={isModerator}
          onClose={() => setModeratorActionOpen(false)}
        />
      )}

      {questionnaireOpen && (
        <QuestionnaireModal
          savedResponse={savedResponse}
          onClose={() => { setQuestionnaireOpen(false); refetchQuestionnaire() }}
        />
      )}

      {voteResultsOpen && table.session_id && (
        <VotedAssertionsModal
          title="Résultats du vote"
          sessionId={table.session_id}
          tableId={table.id}
          onClose={() => setVoteResultsOpen(false)}
        />
      )}
    </>
  )
}
