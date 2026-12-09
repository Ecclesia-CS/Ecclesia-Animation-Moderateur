import { DEBATE_RULES, DEBATE_RULES_APP_HINT } from '../lib/debateRules'
import { DOC_REGLES_URL } from '../lib/docLinks'
import FondQuadrille from './FondQuadrille'

interface Props {
  onConfirm(): void
}

/** Lecture rapide des règles du débat — confirmation individuelle, sans attente des autres (D1). */
export default function DebateRulesModal({ onConfirm }: Props) {
  return (
    <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-white w-full max-w-sm max-h-[90vh] shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree">
        <div className="relative overflow-hidden bg-bleu-fonce px-6 py-5 text-center">
          <FondQuadrille cases={3} />
          <div className="relative">
            <p className="text-2xl mb-1">📜</p>
            <h2 className="font-sans text-xl font-bold tracking-[-0.01em] text-creme">Règles d'Ecclesia lors des débats</h2>
            <span aria-hidden="true" className="filet-spectre mx-auto mt-3 block w-12" />
          </div>
        </div>
        <div className="px-6 py-5 text-sm text-anthracite/80 leading-relaxed overflow-y-auto">
          <ol className="space-y-1.5">
            {DEBATE_RULES.map((regle, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-5 shrink-0 font-bold text-indigo-600 tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                <span>{regle}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-xs text-gray-600">{DEBATE_RULES_APP_HINT}</p>
          <a
            href={DOC_REGLES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-block text-xs font-semibold text-indigo-600 underline underline-offset-2 hover:text-indigo-800
              focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair rounded-sm"
          >
            Lire la fiche complète
          </a>
        </div>
        <div className="px-6 pb-6">
          <button
            onClick={onConfirm}
            className="w-full rounded-[8px] py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors
              focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            J'ai lu
          </button>
        </div>
      </div>
    </div>
  )
}
