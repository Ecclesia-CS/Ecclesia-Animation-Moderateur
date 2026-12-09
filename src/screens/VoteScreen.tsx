import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { privateChannel } from '../lib/realtime'
import {
  castVote, getVoteResults, confirmAttendance, registerSessionMember,
  hasQuestionnaireResponse, getMyAssertionIds, tryClaimModeratorStatus,
  canProposeAssertion, proposalsMentionable, countBlank,
  PSEUDO_TAKEN_MESSAGE, PSEUDO_PUBLIC_NOTICE, getMyEntryResponse,
} from '../lib/voting'
import { extractErr, titreSeance } from '../lib/utils'
import { getSessionById, getSessionByJoinCode } from '../lib/sessions'
import { lastNameStore } from '../lib/storage'
import type { Assertion, AssertionVote, EntryResponse, Session, SessionMember, VoteResult, VoteValue } from '../lib/types'
import VoteResultsSummary from '../components/voting/VoteResultsSummary'
import PseudoForm from '../components/voting/PseudoForm'
import OnboardingForm from '../components/voting/OnboardingForm'
import PairingModal from '../components/voting/PairingModal'
import PairingRequestsNotice from '../components/voting/PairingRequestsNotice'
import AssertionCard from '../components/voting/AssertionCard'
import VoteProgress from '../components/voting/VoteProgress'
import SubmitAssertionModal from '../components/voting/SubmitAssertionModal'
import NotesModal from '../components/NotesModal'
import ReclaimCodeDisplay from '../components/voting/ReclaimCodeDisplay'
import AllocatingScreen from './AllocatingScreen'
import SessionQuestionnaireForm from '../components/voting/SessionQuestionnaireForm'
import JoinTableForm from '../components/JoinTableForm'
import ModeratorClaimModal from '../components/voting/ModeratorClaimModal'
import { isConsentPoll, itemNoun, sessionTypeOf } from '../lib/phaseLabels'
import ConsentVoteList from '../components/voting/ConsentVoteList'
import { DOC_BIAIS_URL, DOC_FALLACIES_URL, DOC_REGLES_URL, DOC_INFO_LABEL, DOC_SUMMARY_LABEL, showPedagogyDocs } from '../lib/docLinks'
import ResultsMapScreen from './ResultsMapScreen'
import RenamePseudoModal from '../components/voting/RenamePseudoModal'
import ModeratorDeclareField from '../components/voting/ModeratorDeclareField'
import DocNudge from '../components/voting/DocNudge'
import PageParcours, { BOUTON_VERRE_PARCOURS, CarteMessage } from '../components/PageParcours'
import EcranChargement from '../components/EcranChargement'
import FondQuadrille from '../components/FondQuadrille'
import EnTeteFenetre from '../components/EnTeteFenetre'

interface VoteScreenProps {
  sessionJoinCode: string
  onTableJoined?: (tableId: string, participantId: string, isModerator: boolean) => void
}

type Step = 'loading' | 'error' | 'pseudo' | 'reclaim_code' | 'confirm_attendance' | 'onboarding' | 'waiting' | 'vote' | 'allocating' | 'questionnaire' | 'closed' | 'ended' | 'not_open'

/** Fisher-Yates shuffle — immutable */
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Insère chaque nouvel élément à une position aléatoire (par élément) plutôt qu'en fin de
 * liste. Sans ça, les assertions approuvées après le chargement initial (le cas normal —
 * la modération tourne pendant que les gens votent) arrivent toujours dans le même ordre
 * pour tout le monde via Realtime/polling, ce qui annule en pratique le shuffle initial.
 */
function insertRandomly<T>(prev: T[], items: T[]): T[] {
  const next = [...prev]
  for (const item of items) {
    const idx = Math.floor(Math.random() * (next.length + 1))
    next.splice(idx, 0, item)
  }
  return next
}

export default function VoteScreen({ sessionJoinCode, onTableJoined }: VoteScreenProps) {
  const [step, setStep] = useState<Step>('loading')
  const [errorMsg, setErrorMsg] = useState('')

  const [session, setSession] = useState<Session | null>(null)
  const [member, setMember] = useState<SessionMember | null>(null)
  const memberRef = useRef<SessionMember | null>(null)

  // Chantier 93 — code de rappel tiré EN BASE à l'inscription et renvoyé une
  // seule fois (`new_reclaim_code`) : montré à toutes les phases, plus
  // seulement en pré-vote, puisqu'il est désormais exigé à toute reconnexion.
  const [reclaimCode, setReclaimCode] = useState<string | null>(null)
  // Confirmation présentielle
  const [confirmPseudo, setConfirmPseudo] = useState<string>('')
  // 'known_user' = membre identifié par user_id (même appareil, attending=false)
  // 'reclaim'    = nouvel appareil, reclaim par pseudo ou code
  const [confirmMode, setConfirmMode] = useState<'known_user' | 'reclaim'>('reclaim')

  // Vote step state
  const [assertions, setAssertions] = useState<Assertion[]>([]) // shuffled order
  const [myVotes, setMyVotes] = useState<Map<string, AssertionVote>>(new Map())
  const [assertionIndex, setAssertionIndex] = useState(0)
  const [showSubmitModal,    setShowSubmitModal]    = useState(false)
  const [afterBlank,         setAfterBlank]         = useState(false)
  const [proposedCount,      setProposedCount]      = useState(0)
  const [showVoteIntro,      setShowVoteIntro]      = useState(false)
  const [showAllAssertions,  setShowAllAssertions]  = useState(false)
  // D16 — revoir/changer un vote déjà posé (assertion ouverte dans une carte dédiée)
  const [revoteAssertion,    setRevoteAssertion]    = useState<Assertion | null>(null)
  const [allAssertionResults, setAllAssertionResults] = useState<VoteResult[]>([])
  const [allResultsLoading,  setAllResultsLoading]  = useState(false)

  // Outils panel
  const [showToolsPanel,  setShowToolsPanel]  = useState(false)
  const [showNotesModal,  setShowNotesModal]  = useState(false)
  // Chantier 73 — déclaration modérateur, déplacée du header (ModeratorAccessPanel)
  // vers le panneau Outils. Même piège que showNotesModal (voir CLAUDE.md) : l'état
  // vit dans le parent, pas dans VoteToolsPanel, sinon onClose() démonte le panneau
  // avant que la modale ne s'ouvre.
  const [showModeratorClaimModal, setShowModeratorClaimModal] = useState(false)
  const [showLiveResults, setShowLiveResults] = useState(false)
  // Chantier 93 — changer son nom depuis les outils du vote.
  const [showRenameModal, setShowRenameModal] = useState(false)
  // Chantier 92 — binômes (état dans le parent, même piège que NotesModal).
  const [showPairingModal, setShowPairingModal] = useState(false)
  // Chantier 150 — modifier son questionnaire d'entrée (phase voting uniquement).
  // `loaded` distingue « lecture en cours » de « aucune réponse enregistrée ».
  const [editEntry, setEditEntry] = useState<{ loaded: boolean; initial: EntryResponse | null; error: string | null } | null>(null)

  // Message d'intro affiché une fois par séance : explique les phases de l'app
  const [showAppIntro, setShowAppIntro] = useState(false)

  // H11 — explication du badge "vous êtes modérateur"
  const [showModeratorInfo, setShowModeratorInfo] = useState(false)

  // G12 — pop-up unique annonçant le vote à distance (pre_voting), remplace l'ancienne bannière inline
  const [showPreVotingAnnounce, setShowPreVotingAnnounce] = useState(false)

  // Proposition nudge every 10 votes
  const [nextNudgeAt,      setNextNudgeAt]      = useState(10)
  const [showProposalNudge, setShowProposalNudge] = useState(false)
  // Chantier 121 — n'initialiser le seuil qu'une fois par montage, sur le premier
  // chargement réel des votes : sans ça, chaque reload repart de nextNudgeAt=10 et
  // rouvre immédiatement le nudge dès que le seuil de 10 votes est déjà dépassé.
  const nudgeInitializedRef = useRef(false)

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)

  // Résultats consensus/dissensus (chargés quand tout est voté)
  const [voteResults,    setVoteResults]    = useState<VoteResult[]>([])
  const [resultsLoading, setResultsLoading] = useState(false)

  useEffect(() => {
    if (!session || assertions.length === 0) return
    const allVoted = assertions.every(a => myVotes.has(a.id))
    if (!allVoted) return
    setResultsLoading(true)
    getVoteResults(session.id)
      .then(setVoteResults)
      .catch(() => {})
      .finally(() => setResultsLoading(false))
  }, [assertions, myVotes, session])

  // Garde memberRef synchronisé pour les closures Realtime
  useEffect(() => { memberRef.current = member }, [member])

  // ── Chantier 35 — statut modérateur en direct ──────────────────────────────
  // Le superadmin peut poser/retirer `is_moderator` (onglet Membres ou Tables)
  // pendant que ce participant est sur cet écran (badge "Vous êtes modérateur"
  // ici, et `member.is_moderator` réutilisé tel quel au clic "Rejoindre" dans
  // AllocatingScreen) : sans ça, seul un reload le rattrapait.
  useEffect(() => {
    if (!member) return
    const channel = privateChannel(`session-member:${member.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'session_members', filter: `id=eq.${member.id}` },
        payload => { setMember(payload.new as SessionMember) },
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [member?.id])

  // ── Init ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    async function init() {
      // 1. Auth
      let authSession = (await supabase.auth.getSession()).data.session
      if (!authSession) {
        const { data } = await supabase.auth.signInAnonymously()
        authSession = data.session
      }
      if (!authSession) {
        setErrorMsg('Impossible de créer une session anonyme.')
        setStep('error')
        return
      }

      // 2. Fetch session by join_code
      const sess = await getSessionByJoinCode(sessionJoinCode).catch(() => null)

      if (!sess) {
        setErrorMsg('Séance introuvable.')
        setStep('error')
        return
      }
      const s = sess
      setSession(s)

      // Message d'intro "comment fonctionne l'app" — une fois par séance
      if (!localStorage.getItem(`ecclesia_app_intro_${s.id}`)) {
        setShowAppIntro(true)
      }

      // G12 — annonce du vote à distance, une fois par séance, uniquement en pre_voting
      if (s.phase === 'pre_voting' && sessionTypeOf(s) !== 'poll' && !localStorage.getItem(`ecclesia_prevoting_announce_${s.id}`)) {
        setShowPreVotingAnnounce(true)
      }

      // 3. Check if already a member
      const { data: existingMember } = await supabase
        .from('session_members')
        .select('*')
        .eq('session_id', s.id)
        .eq('user_id', authSession.user.id)
        .maybeSingle()

      if (!existingMember) {
        // Chantier 65 — une séance en brouillon n'accepte encore aucune inscription
        // (register_session_member la refuse côté serveur) : pas la peine de montrer
        // le formulaire de pseudo pour échouer ensuite.
        if (s.phase === 'draft') {
          setStep('not_open')
          return
        }
        // Can't join if the vote phase is already over
        if (s.phase !== 'pre_voting' && s.phase !== 'voting' && s.phase !== 'allocating') {
          setErrorMsg('Le vote est terminé, tu ne peux plus rejoindre cette séance.')
          setStep('ended')
          return
        }
        setStep('pseudo')
        return
      }
      const m = existingMember as SessionMember
      setMember(m)

      // 3b. Route based on phase — allocating: on reste sur le vote avec bannière
      if (s.phase === 'debating') {
        setStep('allocating')
        return
      }
      if (s.phase === 'closed' || s.phase === 'post_voting') {
        // Chantier 39 — plus de phase 'questionnaire' dédiée : le formulaire
        // se propose avant l'écran de clôture tant qu'il n'a pas été rempli.
        // Chantier 89 — 'post_voting' (débat fini, revote possible) suit le
        // même chemin que 'closed' : les deux mènent à l'écran de résultats.
        const answered = await hasQuestionnaireResponse(s.id)
        setStep(answered ? 'closed' : 'questionnaire')
        return
      }

      // 3c. En phase voting ou allocating : si le membre n'a pas confirmé sa
      //     présence → confirmation. Chantier 61 : `allocating` ajouté — un
      //     pré-votant qui ouvre le lien pendant que les groupes se forment
      //     est sur place ; sans ça il restait `attending_in_person = false`
      //     et n'était donc jamais compté comme présent.
      if ((s.phase === 'voting' || s.phase === 'allocating') && !m.attending_in_person) {
        setConfirmPseudo(m.pseudo)
        setConfirmMode('known_user')   // identifié par user_id, même appareil
        setStep('confirm_attendance')
        return
      }

      // 4. Check if already answered onboarding
      const { data: existingResponse } = await supabase
        .from('entry_responses')
        .select('id')
        .eq('session_id', s.id)
        .eq('member_id', m.id)
        .maybeSingle()

      if (!existingResponse) {
        // En pré-vote : pas d'onboarding — aller directement au vote.
        // Chantier 71 : idem si l'onboarding est désactivé pour cette séance.
        if (s.phase === 'pre_voting' || !s.onboarding_enabled) {
          await loadVoteData(s, m)
          return
        }
        setStep('onboarding')
        return
      }

      // 5. If session is in draft or pre_voting, show waiting screen
      if (s.phase === 'draft') {
        setStep('waiting')
        subscribeForWaiting(s, m)
        return
      }
      if (s.phase === 'pre_voting') {
        // Déjà inscrit et déjà onboardé (ou pré-vote) → vote
      }

      // 6. Load vote data
      await loadVoteData(s, m)
    }

    // Une coupure réseau pendant l'initialisation ne doit pas laisser l'écran de
    // chargement tourner sans fin : on le dit, avec de quoi recharger.
    init().catch(() => {
      setErrorMsg('La connexion à la séance a échoué. Vérifie ton réseau, puis recharge la page.')
      setStep('error')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionJoinCode])

  // ── Subscribe to phase changes while waiting (draft phase) ──────────────
  function subscribeForWaiting(s: Session, m: SessionMember) {
    if (channelRef.current) supabase.removeChannel(channelRef.current)

    const channel = privateChannel(`vote-wait:${s.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'sessions',
          filter: `id=eq.${s.id}`,
        },
        async payload => {
          const updated = payload.new as Session
          setSession(updated)
          if (updated.phase === 'pre_voting' || updated.phase === 'allocating') {
            loadVoteData(updated, m)
          } else if (updated.phase === 'voting') {
            // Transition pré-vote → vote : si le membre n'a pas confirmé sa présence,
            // lui demander avant de charger les votes
            if (!m.attending_in_person) {
              setConfirmPseudo(m.pseudo)
              setStep('confirm_attendance')
            } else {
              loadVoteData(updated, m)
            }
          } else if (updated.phase === 'debating') {
            setStep('allocating')
          } else if (updated.phase === 'closed' || updated.phase === 'post_voting') {
            // Chantier 39 — plus de phase 'questionnaire' dédiée
            const answered = await hasQuestionnaireResponse(updated.id)
            setStep(answered ? 'closed' : 'questionnaire')
          } else if (updated.phase !== 'draft') {
            setStep('ended')
          }
          // draft → draft: stay on waiting
        },
      )
      .subscribe()

    channelRef.current = channel
  }

  // ── Load assertions + votes ───────────────────────────────────────────────
  async function loadVoteData(s: Session, m: SessionMember) {
    const [{ data: assertionRows }, { data: voteRows }, myAssertionIds] = await Promise.all([
      supabase
        .from('assertions')
        .select('id, session_id, content, status, created_at') // pas member_id (E2 — anonymat des auteurs)
        .eq('session_id', s.id)
        .eq('status', 'approved'),
      supabase
        .from('assertion_votes')
        .select('*')
        .eq('member_id', m.id),
      // chantier 51 — RPC, la colonne member_id n'est plus lisible directement.
      // .catch : un échec ne doit pas faire rejeter tout le Promise.all et bloquer
      // le chargement des assertions/votes (cf. SuperadminScreen.loadGroups, même garde).
      getMyAssertionIds(s.id).catch(() => [] as string[]),
    ])

    const allAssertions = (assertionRows ?? []) as Assertion[]
    const allVotes = (voteRows ?? []) as AssertionVote[]

    // Build vote map
    const voteMap = new Map<string, AssertionVote>()
    for (const v of allVotes) voteMap.set(v.assertion_id, v)

    // Shuffle: unvoted first, then voted
    const unvoted = shuffle(allAssertions.filter(a => !voteMap.has(a.id)))
    const voted = shuffle(allAssertions.filter(a => voteMap.has(a.id)))
    const ordered = [...unvoted, ...voted]

    setAssertions(ordered)
    setMyVotes(voteMap)
    setProposedCount(myAssertionIds.length)
    setAssertionIndex(0)
    // Chantier 121 — seuil du nudge "Proposer" initialisé sur le compte déjà voté,
    // pas remis à 10 : sinon le popup revient à chaque reload une fois 10 votes dépassés.
    if (!nudgeInitializedRef.current) {
      nudgeInitializedRef.current = true
      setNextNudgeAt(Math.floor(voteMap.size / 10) * 10 + 10)
    }
    // F3 — affiché une seule fois par séance, pas à chaque rechargement/re-vote.
    if (!localStorage.getItem(`ecclesia_vote_intro_${s.id}`)) setShowVoteIntro(true)
    setStep('vote')

    // Subscribe Realtime
    subscribeRealtime(s, m, voteMap, ordered)
  }

  // ── Realtime ──────────────────────────────────────────────────────────────
  function subscribeRealtime(
    s: Session,
    m: SessionMember,
    initialVotes: Map<string, AssertionVote>,
    initialAssertions: Assertion[],
  ) {
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current)
    }

    const channel = privateChannel(`vote:${s.id}`)
      // New approved assertions
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'assertions',
          filter: `session_id=eq.${s.id}`,
        },
        payload => {
          const a = payload.new as Assertion
          if (a.status !== 'approved') return
          setAssertions(prev => {
            if (prev.some(x => x.id === a.id)) {
              // update existing (e.g. pending → approved)
              return prev.map(x => (x.id === a.id ? a : x))
            }
            // Nouvelle assertion : position aléatoire, pas en fin de liste (F8)
            return insertRandomly(prev, [a])
          })
        },
      )
      // Session phase changes
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'sessions',
          filter: `id=eq.${s.id}`,
        },
        async payload => {
          const updated = payload.new as Session
          setSession(updated)
          if (updated.phase === 'debating') {
            setStep('allocating')
          } else if (updated.phase === 'closed' || updated.phase === 'post_voting') {
            // Chantier 39 — plus de phase 'questionnaire' dédiée
            const answered = await hasQuestionnaireResponse(updated.id)
            setStep(answered ? 'closed' : 'questionnaire')
          } else if (updated.phase === 'draft') {
            // Admin reverted to draft — go back to waiting
            setStep('waiting')
            subscribeForWaiting(updated, m)
          } else if (updated.phase === 'voting') {
            // Transition pré-vote → vote en cours de session
            const currentMember = memberRef.current
            if (currentMember && !currentMember.attending_in_person) {
              setConfirmPseudo(currentMember.pseudo)
              setConfirmMode('known_user')
              setStep('confirm_attendance')
            }
            // Si already attending : rester sur le step vote
          } else if (updated.phase !== 'allocating' && updated.phase !== 'pre_voting') {
            setStep('ended')
          }
        },
      )
      .subscribe()

    // Keep refs for cleanup
    channelRef.current = channel

    // Suppress unused warnings — these are captured in closures indirectly
    void initialVotes
    void initialAssertions
    void m
  }

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (channelRef.current) supabase.removeChannel(channelRef.current)
    }
  }, [])

  // Polling fallback : récupère les assertions approuvées toutes les 10s
  useEffect(() => {
    if (step !== 'vote' || !session) return
    const interval = setInterval(async () => {
      const { data } = await supabase
        .from('assertions')
        .select('id, session_id, content, status, created_at') // pas member_id (E2 — anonymat des auteurs)
        .eq('session_id', session.id)
        .eq('status', 'approved')
      if (!data) return
      setAssertions(prev => {
        const incoming = data as Assertion[]
        const newOnes = incoming.filter(a => !prev.some(p => p.id === a.id))
        // Position aléatoire par élément, pas un append en bloc en fin de liste (F8)
        return newOnes.length > 0 ? insertRandomly(prev, newOnes) : prev
      })
    }, 10000)
    return () => clearInterval(interval)
  }, [step, session])

  // ── Polling de secours phase (fallback Realtime — Messenger / WebSocket indisponible) ──
  useEffect(() => {
    if (step !== 'waiting' && step !== 'vote') return
    if (!session || !member) return

    const sessionId  = session.id
    const knownPhase = session.phase
    const m = member

    const interval = setInterval(async () => {
      const s = await getSessionById(sessionId).catch(() => null)
      if (!s) return
      // Chantier 153 — réglages de proposition modifiés en cours de séance : le
      // Realtime peut être coupé (Messenger), on les rattrape ici sans toucher au reste.
      setSession(prev => (
        prev && (
          prev.assertions_locked !== s.assertions_locked ||
          prev.assertions_vote_first !== s.assertions_vote_first ||
          prev.max_assertions_per_member !== s.max_assertions_per_member
        )
          ? {
              ...prev,
              assertions_locked: s.assertions_locked,
              assertions_vote_first: s.assertions_vote_first,
              max_assertions_per_member: s.max_assertions_per_member,
            }
          : prev
      ))
      if (s.phase === knownPhase) return

      setSession(s)
      if (s.phase === 'pre_voting' || s.phase === 'allocating') {
        if (step === 'waiting') loadVoteData(s, m)
      } else if (s.phase === 'voting') {
        if (step === 'waiting') {
          // Transition pré-vote → vote : vérifier si confirmation présentielle requise
          if (!m.attending_in_person) {
            setConfirmPseudo(m.pseudo)
            setConfirmMode('known_user')
            setStep('confirm_attendance')
          } else {
            loadVoteData(s, m)
          }
        } else if (step === 'vote' && !m.attending_in_person) {
          // Déjà en train de voter mais attending = false → demander confirmation
          setConfirmPseudo(m.pseudo)
          setConfirmMode('known_user')
          setStep('confirm_attendance')
        }
      } else if (s.phase === 'debating') {
        setStep('allocating')
      } else if (s.phase === 'closed' || s.phase === 'post_voting') {
        // Chantier 39 — plus de phase 'questionnaire' dédiée
        const answered = await hasQuestionnaireResponse(s.id)
        setStep(answered ? 'closed' : 'questionnaire')
      }
    }, 10_000)

    return () => clearInterval(interval)
  }, [step, session?.id, session?.phase, member?.id])

  // Chantier 153 — verrou, « voter d'abord » et plafond par personne, en un
  // seul prédicat (voir lib/voting.ts). Sert aux boutons et au nudge ci-dessous.
  const canProposeNow = session
    ? canProposeAssertion(session, {
        unvotedCount: assertions.filter(a => !myVotes.has(a.id)).length,
        proposedCount,
        blankCount: countBlank(myVotes),
      })
    : false

  // ── Nudge "Proposer" toutes les 10 assertions votées ─────────────────────
  useEffect(() => {
    if (step !== 'vote') return
    // Chantier 133 — pas de nudge à proposer une assertion si la séance a
    // désactivé les propositions. Chantier 153 — ni si le plafond est atteint,
    // ni en « voter d'abord » (le nudge ne tombe que tant qu'il reste à voter).
    if (!canProposeNow) return
    const votedCount = myVotes.size
    const allVoted = assertions.length > 0 && votedCount === assertions.length
    if (votedCount > 0 && votedCount >= nextNudgeAt && !allVoted) {
      setShowProposalNudge(true)
      setNextNudgeAt(n => n + 10)
    }
  }, [myVotes.size, nextNudgeAt, assertions.length, step, canProposeNow])

  // ── Chantier 134 — sondage : pas de débat, donc pas de questionnaire
  // post-débat. Les quatre chemins qui mènent à 'questionnaire' (init,
  // Realtime, polling, onboarding) sont court-circuités ici en un seul point.
  useEffect(() => {
    if (step === 'questionnaire' && sessionTypeOf(session) === 'poll') setStep('closed')
  }, [step, session])

  // ── Redirect vers SessionRouterScreen quand session clôturée ─────────────
  useEffect(() => {
    if (step === 'closed') {
      window.location.hash = '#session/' + sessionJoinCode
    }
  }, [step, sessionJoinCode])

  // ── Fermeture modal intro vote (F3) ────────────────────────────────────────
  function closeVoteIntro() {
    if (session) localStorage.setItem(`ecclesia_vote_intro_${session.id}`, '1')
    setShowVoteIntro(false)
  }

  // ── Vote handler ──────────────────────────────────────────────────────────
  async function handleVote(assertionId: string, vote: VoteValue) {
    const voteRow = await castVote(assertionId, vote)
    // Add vote to map — the assertion disappears from unvotedAssertions automatically,
    // so the next unvoted one slides into view without needing to advance the index.
    setMyVotes(prev => {
      const next = new Map(prev)
      next.set(assertionId, voteRow)
      return next
    })
    // Chantier 169 — après un vote blanc, proposer une formulation plus claire.
    // Respecte verrou et plafond ; ne lève que « voter d'abord ».
    if (vote === 'blank' && session && canProposeAssertion(session, { unvotedCount: 0, proposedCount })) {
      setAfterBlank(true)
      setShowSubmitModal(true)
    }
  }

  // ── Callbacks from children ───────────────────────────────────────────────
  async function handlePseudoSuccess(m: SessionMember) {
    setMember(m)
    // Chantier 93 — une inscription neuve reçoit toujours un code, quelle que
    // soit la phase : on le montre avant toute autre chose, c'est la seule fois
    // où il est lisible.
    if (m.new_reclaim_code) {
      setReclaimCode(m.new_reclaim_code)
      setStep('reclaim_code')
      return
    }
    await continueAfterRegistration(m)
  }

  /** Suite du parcours une fois le code de rappel montré (ou s'il n'y en a pas). */
  async function continueAfterRegistration(m: SessionMember) {
    if (!session) return
    if (session.phase === 'pre_voting' || !session.onboarding_enabled) {
      await loadVoteData(session, m)
    } else {
      setStep('onboarding')
    }
  }

  // Chantier B3 — reconquête d'un profil pré-vote déjà inscrit (pseudo pris).
  // Pas de code de rappel à (re)montrer ici : celui généré côté client pour
  // cette tentative n'a jamais été persisté (registerSessionMember n'a pas
  // été appelé), le vrai reste celui affiché à l'inscription d'origine.
  // Pas d'onboarding non plus : la pré-vote n'en a pas.
  async function handlePseudoReclaimSuccess(m: SessionMember) {
    if (!session) return
    setMember(m)
    await loadVoteData(session, m)
  }

  async function handleConfirmAttendanceSuccess(m: SessionMember) {
    if (!session) return
    setMember(m)
    // Chantier 71 — onboarding désactivé pour cette séance : pas la peine de
    // vérifier entry_responses, direct au vote.
    if (!session.onboarding_enabled) {
      await loadVoteData(session, m)
      return
    }
    // Vérifier si l'onboarding est déjà fait (ex : reclaim depuis un pré-vote)
    const { data: existingResponse } = await supabase
      .from('entry_responses')
      .select('id')
      .eq('session_id', session.id)
      .eq('member_id', m.id)
      .maybeSingle()
    if (existingResponse) {
      await loadVoteData(session, m)
    } else {
      setStep('onboarding')
    }
  }

  // Chantier 67 — un pré-votant qui ne veut pas mentir sur sa présence peut
  // choisir de rester à distance : `attending_in_person` reste `false` (donc
  // exclu de l'allocation), pas de RPC à appeler, juste reprendre le vote.
  // Pas d'onboarding non plus, comme pour `handlePseudoReclaimSuccess` : la
  // pré-vote n'en a pas et ce membre le reste tant qu'il ne confirme pas.
  async function handleContinueRemote() {
    if (!session || !member) return
    await loadVoteData(session, member)
  }

  async function handleOnboardingSuccess(_response: EntryResponse) {
    if (!session || !member) return
    // Re-fetch phase courante — peut avoir changé pendant l'onboarding
    const data = await getSessionById(session.id).catch(() => null)
    const current = data ?? session
    setSession(current)

    if (current.phase === 'draft') {
      setStep('waiting')
      subscribeForWaiting(current, member)
    } else if (current.phase === 'debating') {
      setStep('allocating')
    } else {
      loadVoteData(current, member)
    }
  }

  // Chantier 150 — le serveur refuse de toute façon la modification hors `voting`
  // (submit_entry_response) ; on relit la phase pour ne pas ouvrir un formulaire
  // voué à l'échec si elle a changé depuis l'ouverture des Outils.
  async function openEditEntry() {
    if (!session || !member) return
    setEditEntry({ loaded: false, initial: null, error: null })
    try {
      const [current, initial] = await Promise.all([
        getSessionById(session.id).catch(() => null),
        getMyEntryResponse(session.id, member.id),
      ])
      if (current) setSession(current)
      if ((current ?? session).phase !== 'voting') {
        setEditEntry({ loaded: true, initial: null, error: "Le questionnaire d'entrée n'est plus modifiable : il ne l'est que pendant le vote en présentiel." })
        return
      }
      setEditEntry({ loaded: true, initial, error: null })
    } catch (e) {
      setEditEntry({ loaded: true, initial: null, error: extractErr(e) })
    }
  }

  function handleAssertionSubmitted() {
    setProposedCount(c => c + 1)
    // If moderation_policy = 'open', the assertion will arrive via Realtime
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (step === 'loading') {
    return <EcranChargement texte="Chargement de la séance…" />
  }

  if (step === 'error') {
    return (
      <div className="relative min-h-screen overflow-hidden bg-bleu-fonce text-creme flex flex-col items-center justify-center px-6 text-center">
        <FondQuadrille cases={10} />
        <div className="relative flex max-w-sm flex-col items-center gap-4 animate-montee">
          <div className="text-5xl">😕</div>
          <h1 className="font-sans text-3xl font-bold tracking-[-0.02em]">
            {errorMsg === 'Séance introuvable.' ? 'Séance introuvable' : 'Une erreur est survenue'}
          </h1>
          <p className="text-sm text-creme/75">{errorMsg}</p>
          {errorMsg !== 'Séance introuvable.' && (
            <button type="button" onClick={() => window.location.reload()} className={BOUTON_VERRE_PARCOURS}>
              Recharger la page
            </button>
          )}
          <a
            href="#"
            onClick={() => (window.location.hash = '')}
            className={`mt-2 ${BOUTON_VERRE_PARCOURS}`}
          >
            Retour à l'accueil
          </a>
        </div>
      </div>
    )
  }

  if (step === 'allocating' && session && member) {
    return <AllocatingScreen session={session} member={member} onTableJoined={onTableJoined} />
  }

  if (step === 'questionnaire' && session) {
    return (
      <PageParcours session={session}>
        <SessionQuestionnaireForm
          sessionId={session.id}
          // 'closed' (pas 'ended') : réutilise la redirection déjà en place
          // vers #session/<code>, qui enchaîne sur les résultats via
          // SessionRouterScreen — pas de cul-de-sac.
          onDone={() => setStep('closed')}
        />
      </PageParcours>
    )
  }

  if (step === 'closed') {
    // useEffect ci-dessus redirige vers #session/<code>
    // Ce spinner s'affiche pendant la transition
    return <EcranChargement texte="Chargement des résultats…" />
  }

  if (step === 'not_open') {
    return (
      <PageParcours session={session!}>
        <CarteMessage icone="🔒" titre="Séance pas encore ouverte">
          Cette séance est encore en préparation. Reviens un peu plus tard, ou contacte l'organisateur si tu penses que c'est une erreur.
        </CarteMessage>
      </PageParcours>
    )
  }

  if (step === 'ended') {
    // Arrivé en retard pendant le débat, jamais inscrit au vote (D14) — formulaire de
    // rattrapage : rejoindre directement une table avec le code affiché en salle.
    if (session?.phase === 'debating') {
      return (
        <PageParcours session={session}>
            <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white shadow-sm p-6 animate-montee">
              <div className="text-center mb-4">
                <div className="text-5xl mb-4">🗣️</div>
                <h2 className="font-sans text-2xl font-bold tracking-[-0.01em] text-bleu-fonce">Débat en cours</h2>
                <p className="text-sm text-gray-600 mt-3 leading-relaxed">
                  Le vote est terminé, mais tu peux rejoindre une table directement avec le code affiché à la table que l'administrateur t'assignera, ou que tu choisiras. Si ce n'est pas évident, le modérateur te fournira le code.
                </p>
              </div>
              <JoinTableForm
                onJoined={(tableId, participantId, isModerator) => {
                  if (onTableJoined) onTableJoined(tableId, participantId, isModerator)
                }}
              />
            </div>
        </PageParcours>
      )
    }
    return (
      <PageParcours session={session!}>
        <CarteMessage icone="🎉" titre="Phase de vote terminée" note="Attends les instructions de l'organisateur.">
          {errorMsg || 'Merci pour ta participation ! Les résultats vont être analysés pour former les groupes de débat.'}
        </CarteMessage>
      </PageParcours>
    )
  }

  if (step === 'waiting' && session && member) {
    return (
      <PageParcours session={session} sousTitre={member.pseudo}>
        {showAppIntro
          ? <AppIntroModal session={session} onClose={() => setShowAppIntro(false)} />
          : showPreVotingAnnounce && <PreVotingAnnounceModal session={session} onClose={() => setShowPreVotingAnnounce(false)} />}
        <CarteMessage icone="⏳" titre="En attente de l'organisateur" note="Tu seras automatiquement redirigé(e) quand le vote commencera.">
          Bienvenue <strong className="text-anthracite">{member.pseudo}</strong> ! L'organisateur va ouvrir le vote dans quelques instants.
        </CarteMessage>
        <div className="mt-4 text-center">
            <p className="text-xs text-gray-600">
              Ça ne bouge pas ?{' '}
              <button onClick={() => window.location.reload()} className="rounded-[8px] font-semibold text-bleu-fonce underline decoration-bleu-fonce/40 underline-offset-4 hover:decoration-bleu-clair transition-colors">
                Recharge la page
              </button>{' '}
              : c'est possible et parfois nécessaire pour voir les nouvelles infos.
            </p>
        </div>
      </PageParcours>
    )
  }

  if (step === 'pseudo' && session) {
    const intro = showAppIntro
      ? <AppIntroModal session={session} onClose={() => setShowAppIntro(false)} />
      : showPreVotingAnnounce ? <PreVotingAnnounceModal session={session} onClose={() => setShowPreVotingAnnounce(false)} /> : null
    // En phase voting ou allocating : formulaire combiné pseudo OU code (pas de
    // double écran). Chantier 61 : `allocating` ajouté — c'est ce formulaire,
    // et lui seul, qui sait retrouver une inscription existante par nom OU par
    // code de rappel ; `PseudoForm` ne câble sa reconquête que pour `pre_voting`.
    if (session.phase === 'voting' || session.phase === 'allocating') {
      return (
        <PageParcours session={session}>
          {intro}
          <VotingEntryForm
            session={session}
            onNewMember={handlePseudoSuccess}
            onConfirmed={handleConfirmAttendanceSuccess}
          />
        </PageParcours>
      )
    }
    return (
      <PageParcours session={session}>
        {intro}
        <PseudoForm
          session={session}
          onSuccess={handlePseudoSuccess}
          onReclaimSuccess={handlePseudoReclaimSuccess}
        />
      </PageParcours>
    )
  }

  if (step === 'reclaim_code' && session && member && reclaimCode) {
    return (
      <PageParcours session={session} sousTitre={member.pseudo}>
        <ReclaimCodeDisplay
          pseudo={member.pseudo}
          code={reclaimCode}
          onContinue={() => continueAfterRegistration(member)}
        />
      </PageParcours>
    )
  }

  if (step === 'confirm_attendance' && session) {
    return (
      <PageParcours session={session}>
        {showAppIntro
          ? <AppIntroModal session={session} onClose={() => setShowAppIntro(false)} />
          : showPreVotingAnnounce && <PreVotingAnnounceModal session={session} onClose={() => setShowPreVotingAnnounce(false)} />}
        <AttendanceConfirmScreen
          session={session}
          pseudo={confirmPseudo}
          mode={confirmMode}
          onConfirmed={handleConfirmAttendanceSuccess}
          onContinueRemote={handleContinueRemote}
          onSwitchToReclaim={() => setConfirmMode('reclaim')}
          onChangePseudo={() => {
            setConfirmPseudo('')
            setStep('pseudo')
          }}
        />
      </PageParcours>
    )
  }

  if (step === 'onboarding' && session && member) {
    return (
      <PageParcours session={session} sousTitre={member.pseudo}>
        <OnboardingForm sessionId={session.id} member={member} onSuccess={handleOnboardingSuccess} />
      </PageParcours>
    )
  }

  // Chantier 134 — sondage : résultats et camps consultables pendant le vote.
  if (step === 'vote' && session && member && showLiveResults) {
    return <ResultsMapScreen session={session} memberId={member.id} onBack={() => setShowLiveResults(false)} />
  }

  if (step === 'vote' && session && member) {
    const votedCount = assertions.filter(a => myVotes.has(a.id)).length
    // Only show assertions that haven't been voted on yet
    const unvotedAssertions = assertions.filter(a => !myVotes.has(a.id))
    const allVoted = assertions.length > 0 && unvotedAssertions.length === 0
    // Clamp index in case the array shrank
    const safeIdx = unvotedAssertions.length > 0
      ? Math.min(assertionIndex, unvotedAssertions.length - 1)
      : 0
    const currentAssertion = unvotedAssertions[safeIdx] ?? null
    // Chantier 160 — sondage en vote par consentement : liste d'options à deux
    // boutons, sans « Passer », ni camps, ni carte.
    const consent = isConsentPoll(session)

    return (
      <PageParcours
        session={session}
        sousTitre={member.pseudo}
        largeur="large"
        actions={<>
          {/* Chantier 152 — propositions désactivées : le bouton disparaît (pas grisé).
              Chantier 153 — idem tant qu'il reste à voter (« voter d'abord ») ou une
              fois le plafond atteint. */}
          {canProposeNow && (
            <button onClick={() => setShowSubmitModal(true)} className={BOUTON_VERRE_PARCOURS}>
              ✏️ Proposer
            </button>
          )}
          <button onClick={() => setShowToolsPanel(true)} className={BOUTON_VERRE_PARCOURS}>
            Outils
          </button>
        </>}
        basEnTete={member.is_moderator && sessionTypeOf(session) !== 'poll' ? (
          <button
            type="button"
            onClick={() => setShowModeratorInfo(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-amber-300/50 bg-amber-300/10 px-3 text-xs font-semibold text-amber-100
              transition-colors hover:border-amber-300/80 hover:bg-amber-300/20
              focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-bleu-fonce"
          >
            🎙️ Vous êtes modérateur
          </button>
        ) : undefined}
      >
        {showModeratorInfo && <ModeratorInfoModal onClose={() => setShowModeratorInfo(false)} />}

        {/* Allocating banner */}
        {session.phase === 'allocating' && (
          <div className="mb-3 rounded-[12px] p-3.5 bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1 leading-relaxed">
            <p>⏳ L'organisateur forme les groupes de débat à partir des votes de tout le monde. Tu peux encore voter, mais ton vote n'influencera plus la répartition des tables.</p>
            <p>
              Si l'écran ne bouge pas quand ton groupe est prêt,{' '}
              <button onClick={() => window.location.reload()} className="rounded-[8px] underline hover:text-amber-900">
                recharge la page
              </button>.
            </p>
          </div>
        )}

        {/* Chantier 165 — quelqu'un m'a cité comme binôme : le lui rendre en un geste.
            Phase de vote présentiel seulement (les binômes ne se déclarent pas ailleurs). */}
        {session.phase === 'voting' && <PairingRequestsNotice sessionId={session.id} />}

        {/* Progress */}
        <VoteProgress
          voted={votedCount}
          total={assertions.length}
          proposed={proposedCount}
          label={consent ? 'options avec ton avis' : undefined}
        />

        {sessionTypeOf(session) === 'poll' && (
          <div className="mt-3">
            <button
              onClick={() => setShowLiveResults(true)}
              className="w-full rounded-[8px] py-2 px-4 bg-white shadow-sm border border-bleu-fonce/20 hover:border-bleu-fonce/40 hover:bg-bleu-fonce/[0.04] text-bleu-fonce text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair"
            >
              {consent ? '📊 Voir les résultats en direct' : '📊 Voir les résultats et les camps en direct'}
            </button>
          </div>
        )}

        {/* Vote area */}
        {consent ? (
          assertions.length === 0 ? (
            <EmptyAssertions
              canPropose={canProposeNow}
              onPropose={() => setShowSubmitModal(true)}
              noun="option"
            />
          ) : (
            <div className="pt-3">
              <ConsentVoteList assertions={assertions} myVotes={myVotes} onVote={handleVote} />
            </div>
          )
        ) : allVoted ? (
          <div className="flex-1 overflow-auto pb-6">
            {/* Header compact */}
            <div className="text-center py-5 px-6">
              <div className="text-4xl mb-2">🏆</div>
              <h2 className="font-sans text-xl font-bold text-bleu-fonce tracking-[-0.01em]">Tu as tout voté !</h2>
              {proposedCount > 0 && (
                <p className="text-xs text-indigo-600 mt-1">
                  ✏️ Tu as proposé {proposedCount} assertion{proposedCount > 1 ? 's' : ''}
                </p>
              )}
              {canProposeNow && (
                <button
                  onClick={() => setShowSubmitModal(true)}
                  className="rounded-[8px] mt-3 py-3 px-5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
                >
                  ✏️ Proposer une assertion
                </button>
              )}
            </div>

            {/* Nudge documentaire */}
            <div className="mb-4">
              <DocNudge session={session} />
            </div>

            {/* Résultats consensus / dissensus */}
            <div>
              <p className="text-[11px] font-bold text-bleu-fonce/70 uppercase tracking-[0.16em] mb-2">
                Ce que vous avez voté
              </p>
              <VoteResultsSummary results={voteResults} loading={resultsLoading} />
            </div>

            {/* Liste des assertions votées + positions collectives */}
            <div className="mt-6">
              <p className="text-[11px] font-bold text-bleu-fonce/70 uppercase tracking-[0.16em] mb-2">
                Tes votes ({assertions.length})
              </p>
              <div className="space-y-2">
                {assertions.map(a => {
                  const v = myVotes.get(a.id)
                  const icon = v?.vote === 'agree' ? '✅' : v?.vote === 'disagree' ? '❌' : '⏭️'
                  const r = voteResults.find(x => x.id === a.id)
                  const total = r ? r.agree_count + r.disagree_count + r.pass_count : 0
                  return (
                    <button
                      key={a.id}
                      onClick={() => setRevoteAssertion(a)}
                      className="rounded-[8px] w-full text-left bg-white border border-bleu-fonce/10 p-3 space-y-2 hover:border-indigo-300 transition-colors"
                    >
                      <div className="flex items-start gap-3">
                        <span className="w-6 shrink-0 text-center text-lg">{icon}</span>
                        <p className="text-xs text-gray-700 leading-relaxed flex-1">{a.content}</p>
                        <span className="text-[10px] text-indigo-500 shrink-0 self-center">Changer</span>
                      </div>
                      {r && total > 0 && (() => {
                        const agreePct    = Math.round((r.agree_count    / total) * 100)
                        const disagreePct = Math.round((r.disagree_count / total) * 100)
                        const passPct     = Math.round((r.pass_count     / total) * 100)
                        return (
                          <div className="space-y-1 pl-8">
                            <div className="flex h-1.5 overflow-hidden bg-gray-100">
                              {agreePct    > 0 && <div className="bg-green-400" style={{ width: `${agreePct}%` }} />}
                              {disagreePct > 0 && <div className="bg-red-400"   style={{ width: `${disagreePct}%` }} />}
                              {passPct     > 0 && <div className="bg-gray-300"  style={{ width: `${passPct}%` }} />}
                            </div>
                            <p className="text-[10px] text-gray-500">
                              ✓ {r.agree_count} pour · ✗ {r.disagree_count} contre · ⏭ {r.pass_count} passe
                            </p>
                          </div>
                        )
                      })()}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        ) : assertions.length === 0 ? (
          <EmptyAssertions
            canPropose={canProposeNow}
            onPropose={() => setShowSubmitModal(true)}
          />
        ) : currentAssertion ? (
          <AssertionCard
            key={currentAssertion.id}
            assertion={currentAssertion}
            existingVote={myVotes.get(currentAssertion.id) ?? null}
            onVote={vote => handleVote(currentAssertion.id, vote)}
            index={safeIdx}
            total={unvotedAssertions.length}
          />
        ) : null}

        {/* Navigation dots — only unvoted */}
        {!consent && unvotedAssertions.length > 1 && !allVoted && (
          <div className="flex justify-center gap-1.5 pb-3 flex-wrap px-4">
            {unvotedAssertions.map((a, i) => (
              <button
                key={a.id}
                onClick={() => setAssertionIndex(i)}
                className={`w-2 h-2 rounded-full transition-colors ${
                  i === safeIdx ? 'bg-indigo-600' : 'bg-gray-300'
                }`}
              />
            ))}
          </div>
        )}

        {/* Bouton "Voir toutes les assertions" */}
        {!consent && assertions.length > 0 && (
          <div className="flex justify-center pb-2">
            <button
              onClick={async () => {
                setAllResultsLoading(true)
                try {
                  const results = await getVoteResults(session.id)
                  setAllAssertionResults(results)
                } catch {
                  setAllAssertionResults([])
                } finally {
                  setAllResultsLoading(false)
                }
                setShowAllAssertions(true)
              }}
              className="rounded-[8px] text-xs text-indigo-500 hover:text-indigo-700 underline underline-offset-2"
            >
              📋 Voir toutes les assertions ({assertions.length})
            </button>
          </div>
        )}

        {/* Submit assertion modal */}
        {showSubmitModal && (
          <SubmitAssertionModal
            session={session}
            afterBlank={afterBlank}
            onClose={() => { setShowSubmitModal(false); setAfterBlank(false) }}
            onSubmitted={handleAssertionSubmitted}
          />
        )}

        {/* Modal intro vote */}
        {showVoteIntro && (
          <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50 p-4"
            onClick={closeVoteIntro}>
            <div className="bg-white w-full max-w-sm shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
              onClick={e => e.stopPropagation()}>
              <div className="relative overflow-hidden bg-bleu-fonce px-6 py-5 text-center">
                <FondQuadrille cases={3} />
                <div className="relative">
                <p className="text-2xl mb-1">🗳️</p>
                <h2 className="font-sans text-xl font-bold text-creme tracking-[-0.01em]">Comment fonctionne le vote ?</h2>
              <span aria-hidden="true" className="filet-spectre mx-auto mt-3 block w-12" />
                </div>
              </div>
              <div className="px-6 py-5 space-y-4 text-sm text-gray-700">
                {consent ? (
                  <>
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">👍</span>
                      <div>
                        <p className="font-semibold text-gray-900">Dis si tu es d'accord</p>
                        <p className="text-gray-500 text-xs mt-0.5">Pour chaque option, touche « D'accord » ou « Pas d'accord ». Tu peux être d'accord avec autant d'options que tu veux.</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">🙂</span>
                      <div>
                        <p className="font-semibold text-gray-900">Pas d'avis, pas de vote</p>
                        <p className="text-gray-500 text-xs mt-0.5">Une option sur laquelle tu ne votes pas compte comme « pas d'avis ».</p>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">👍</span>
                      <div>
                        <p className="font-semibold text-gray-900">Voter sur chaque assertion</p>
                        <p className="text-gray-500 text-xs mt-0.5">Pour chaque affirmation, indique si tu es d'accord, en désaccord, ou si tu préfères passer.</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">⏭️</span>
                      <div>
                        <p className="font-semibold text-gray-900">« Passer » est un vrai choix</p>
                        <p className="text-gray-500 text-xs mt-0.5">Ce n'est pas la même chose que de ne jamais répondre : ça veut dire que tu n'es ni d'accord ni en désaccord, ou que la question n'est pas claire pour toi, et ça compte dans les résultats.</p>
                      </div>
                    </div>
                  </>
                )}
                {proposalsMentionable(session) && (
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">✏️</span>
                    <div>
                      <p className="font-semibold text-gray-900">{consent ? 'Proposer une option' : 'Proposer une assertion'}</p>
                      <p className="text-gray-500 text-xs mt-0.5">Le bouton <strong>Proposer</strong> en haut à droite te permet de soumettre {consent ? 'ta propre option' : 'ta propre affirmation'}.</p>
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">🔄</span>
                  <div>
                    <p className="font-semibold text-gray-900">Tu peux changer d'avis</p>
                    <p className="text-gray-500 text-xs mt-0.5">
                      {consent
                        ? "Touche l'autre bouton d'une option pour changer ta réponse."
                        : 'Reviens sur une assertion déjà votée en la retrouvant dans la liste des assertions.'}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">🔒</span>
                  <div>
                    <p className="font-semibold text-gray-900">Ton vote est anonyme</p>
                    <p className="text-gray-500 text-xs mt-0.5">Ni les autres participants ni les organisateurs ne peuvent voir comment tu as voté. Un lien technique existe dans notre base de données pour te permettre de voter, mais il n'est jamais consulté.</p>
                  </div>
                </div>
              </div>
              <div className="px-6 pb-6">
                <button
                  onClick={closeVoteIntro}
                  className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
                >
                  Commencer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal "Voir toutes les assertions" */}
        {showAllAssertions && (
          <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50 p-4"
            onClick={() => setShowAllAssertions(false)}>
            <div className="bg-white w-full max-w-lg shadow-2xl flex flex-col max-h-[85vh] overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
              onClick={e => e.stopPropagation()}>
              <EnTeteFenetre titre={<>Toutes les assertions ({assertions.length})</>} onClose={() => setShowAllAssertions(false)} />
              <div className="overflow-y-auto flex-1 px-5 py-4 space-y-3">
                {allResultsLoading ? (
                  <p className="text-sm text-gray-500 text-center py-4">Chargement…</p>
                ) : assertions.map(a => {
                  const myVote = myVotes.get(a.id)
                  const result = allAssertionResults.find(r => r.id === a.id)
                  const voteIcon = myVote?.vote === 'agree' ? '✅' : myVote?.vote === 'disagree' ? '❌' : myVote ? '⏭️' : null
                  const unvotedIdx = unvotedAssertions.findIndex(u => u.id === a.id)
                  return (
                    <div key={a.id} className="border border-bleu-fonce/10 p-3 space-y-2">
                      <div className="flex items-start gap-2">
                        {voteIcon
                          ? (
                            <button
                              onClick={() => {
                                setRevoteAssertion(a)
                                setShowAllAssertions(false)
                              }}
                              className="rounded-[8px] shrink-0 flex items-center gap-1 text-[10px] font-medium text-indigo-600 border border-indigo-200 pl-1.5 pr-2 py-0.5 hover:bg-indigo-50 transition-colors"
                              aria-label="Changer mon vote"
                            >
                              <span className="text-sm leading-none">{voteIcon}</span>
                              <span>Changer</span>
                            </button>
                          )
                          : (
                            <button
                              onClick={() => {
                                if (unvotedIdx >= 0) setAssertionIndex(unvotedIdx)
                                setShowAllAssertions(false)
                              }}
                              className="rounded-[8px] shrink-0 text-[10px] font-medium text-indigo-600 border border-indigo-200 px-2 py-0.5 hover:bg-indigo-50 transition-colors"
                            >
                              Voter
                            </button>
                          )
                        }
                        <p className="text-sm text-gray-800 leading-snug flex-1">{a.content}</p>
                      </div>
                      {result && result.total_votes > 0 && (() => {
                        const total = result.total_votes
                        const agreePct    = Math.round((result.agree_count    / total) * 100)
                        const disagreePct = Math.round((result.disagree_count / total) * 100)
                        const passPct     = Math.round((result.pass_count     / total) * 100)
                        return (
                          <div className="space-y-1">
                            <div className="flex h-1.5 overflow-hidden bg-gray-100">
                              {agreePct > 0    && <div className="bg-green-400" style={{ width: `${agreePct}%` }} />}
                              {disagreePct > 0 && <div className="bg-red-400"   style={{ width: `${disagreePct}%` }} />}
                              {passPct > 0     && <div className="bg-gray-300"  style={{ width: `${passPct}%` }} />}
                            </div>
                            <p className="text-[10px] text-gray-500">
                              ✓ {result.agree_count} · ✗ {result.disagree_count} · ⏭ {result.pass_count}
                            </p>
                          </div>
                        )
                      })()}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* Modal "Changer mon vote" (D16) */}
        {revoteAssertion && (
          <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50 p-4"
            onClick={() => setRevoteAssertion(null)}>
            <div className="bg-creme w-full max-w-sm max-h-[90vh] shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
              onClick={e => e.stopPropagation()}>
              <EnTeteFenetre titre={<>Changer mon vote</>} onClose={() => setRevoteAssertion(null)} />
              <div className="overflow-y-auto bg-creme px-4 pb-4">
                <AssertionCard
                  assertion={revoteAssertion}
                  existingVote={myVotes.get(revoteAssertion.id) ?? null}
                  onVote={async vote => {
                    await handleVote(revoteAssertion.id, vote)
                    setRevoteAssertion(null)
                  }}
                  index={0}
                  total={1}
                />
              </div>
            </div>
          </div>
        )}

        {/* Panel Outils */}
        {showToolsPanel && (
          <VoteToolsPanel
            session={session}
            onClose={() => setShowToolsPanel(false)}
            onOpenNotes={() => setShowNotesModal(true)}
            onOpenModeratorClaim={() => setShowModeratorClaimModal(true)}
            onOpenRename={() => setShowRenameModal(true)}
            onOpenPairing={() => setShowPairingModal(true)}
            onOpenEditEntry={openEditEntry}
          />
        )}

        {/* Modifier le questionnaire d'entrée (ouvert depuis VoteToolsPanel — chantier 150) */}
        {editEntry && member && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-gray-50">
            {!editEntry.loaded ? (
              <div className="min-h-screen flex items-center justify-center">
                <p className="text-sm text-gray-500">Chargement…</p>
              </div>
            ) : editEntry.error ? (
              <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4">
                <p className="text-sm text-red-700 text-center">{editEntry.error}</p>
                <button
                  onClick={() => setEditEntry(null)}
                  className="rounded-[8px] px-4 py-2 border border-bleu-fonce/20 text-bleu-fonce text-sm hover:border-bleu-fonce/40 hover:bg-bleu-fonce/[0.04]"
                >
                  Fermer
                </button>
              </div>
            ) : (
              <OnboardingForm
                sessionId={session.id}
                member={member}
                initial={editEntry.initial}
                onCancel={() => setEditEntry(null)}
                onSuccess={() => setEditEntry(null)}
              />
            )}
          </div>
        )}

        {/* Binômes (ouvert depuis VoteToolsPanel — chantier 92) */}
        {showPairingModal && (
          <PairingModal sessionId={session.id} onClose={() => setShowPairingModal(false)} />
        )}

        {/* Notes modal (ouvert depuis VoteToolsPanel) */}
        {showNotesModal && session && (
          <NotesModal sessionId={session.id} onClose={() => setShowNotesModal(false)} />
        )}

        {/* Déclaration modérateur (ouvert depuis VoteToolsPanel — chantier 73) */}
        {showRenameModal && member && (
          <RenamePseudoModal
            sessionId={session.id}
            currentPseudo={member.pseudo}
            isPoll={sessionTypeOf(session) === 'poll'}
            onClose={() => setShowRenameModal(false)}
            onRenamed={next => setMember(m => (m ? { ...m, pseudo: next } : m))}
          />
        )}

        {showModeratorClaimModal && (
          <ModeratorClaimModal
            sessionId={session.id}
            pseudo={member.pseudo}
            alreadyModerator={member.is_moderator}
            onClose={() => setShowModeratorClaimModal(false)}
            onClaimed={setMember}
          />
        )}

        {/* Nudge proposition toutes les 10 assertions — masqué si le verrou
            s'active pendant que le popup est déjà ouvert (chantier 133) */}
        {showProposalNudge && canProposeNow && (
          <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50 p-4"
            onClick={() => setShowProposalNudge(false)}>
            <div className="bg-white w-full max-w-sm shadow-2xl overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
              onClick={e => e.stopPropagation()}>
              <div className="px-6 pt-6 pb-2 text-center">
                <p className="text-3xl mb-2">✏️</p>
                <h2 className="font-sans text-lg font-bold text-bleu-fonce tracking-[-0.01em]">Tu as voté sur {myVotes.size} {itemNoun(session)}s !</h2>
                <p className="text-sm text-gray-500 mt-1">Veux-tu en proposer une à ton tour ?</p>
              </div>
              <div className="px-6 pb-6 pt-4 flex flex-col gap-2">
                <button
                  onClick={() => { setShowProposalNudge(false); setShowSubmitModal(true) }}
                  className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
                >
                  ✏️ Proposer une {itemNoun(session)}
                </button>
                <button
                  onClick={() => setShowProposalNudge(false)}
                  className="rounded-[8px] w-full py-2.5 px-4 text-gray-500 text-sm hover:text-gray-700 transition-colors"
                >
                  Continuer à voter
                </button>
              </div>
            </div>
          </div>
        )}

        {showAppIntro
          ? <AppIntroModal session={session} onClose={() => setShowAppIntro(false)} />
          : showPreVotingAnnounce && <PreVotingAnnounceModal session={session} onClose={() => setShowPreVotingAnnounce(false)} />}
      </PageParcours>
    )
  }

  return null
}

// ── Helper screens ────────────────────────────────────────────────────────────

// ── AppIntroModal ────────────────────────────────────────────────────────────
// Bref aperçu des phases de la séance, affiché une fois à la connexion (D5)

interface AppIntroModalProps {
  session: Session
  onClose: () => void
}

function AppIntroModal({ session, onClose }: AppIntroModalProps) {
  function handleClose() {
    localStorage.setItem(`ecclesia_app_intro_${session.id}`, '1')
    onClose()
  }

  // Chantier 67 — alignées sur les 5 étapes de PhaseIndicator/phaseLabels.ts
  // (chantier 39), qui a introduit un palier « Distanciel » distinct du vote
  // présentiel et fusionné le questionnaire dans « Post-débat » : ce modal en
  // annonçait encore 4, la 5e (pré-vote) n'apparaissait nulle part.
  const introSteps: Array<{ icon: string; label: string; description: string }> = sessionTypeOf(session) === 'poll' ? [
    { icon: '🗳️', label: '1. Vote',
      // Chantier 152 — la mention « propose les tiennes » disparaît quand les propositions sont verrouillées.
      // Chantier 160 — en vote par consentement, ni camps ni analyse : des décomptes par option.
      description: isConsentPoll(session)
        ? (proposalsMentionable(session) ? "Dis si tu es d'accord avec chaque option, et propose les tiennes. " : "Dis si tu es d'accord avec chaque option. ")
          + "Tu peux voir les résultats à tout moment."
        : (proposalsMentionable(session) ? "Vote sur les assertions, et propose les tiennes. " : "Vote sur les assertions. ")
          + "Tu peux voir les résultats et les camps d'opinion à tout moment." },
    { icon: '📊', label: '2. Résultats',
      // Chantier 135 — un sondage d'association n'est jamais rendu public.
      description: session.organization_id
        ? 'À la clôture, tu gardes l\'accès à tes résultats.'
        : 'À la clôture, les résultats restent consultables par tous.' },
  ] : [
    { icon: '🏠', label: '1. Distanciel',
      description: "Si le vote à distance est ouvert, tu peux voter depuis chez toi avant le jour J." },
    { icon: '🗳️', label: '2. Vote en présentiel',
      description: "Le jour J, prends le temps qu'il te faut pour voter sur les assertions." },
    { icon: '🧩', label: '3. Allocation',
      description: "L'app forme des groupes de débat variés à partir des votes de tout le monde." },
    { icon: '💬', label: '4. Débat',
      description: 'Tu rejoins ta table et débats avec ton groupe.' },
    { icon: '📋', label: '5. Post-débat',
      description: 'Un court questionnaire de fin, puis tes résultats.' },
  ]

  return (
    <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-[110] p-4"
      onClick={handleClose}>
      <div className="bg-white w-full max-w-sm shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
        onClick={e => e.stopPropagation()}>
        <div className="relative overflow-hidden bg-bleu-fonce px-6 py-5 text-center">
          <FondQuadrille cases={3} />
          <div className="relative">
          <p className="text-2xl mb-1">🧭</p>
          <h2 className="font-sans text-xl font-bold text-creme tracking-[-0.01em]">Comment se déroule la séance ?</h2>
          <span aria-hidden="true" className="filet-spectre mx-auto mt-3 block w-12" />
          <p className="text-bleu-clair text-xs mt-1">{titreSeance(session.title)}</p>
          </div>
        </div>
        <div className="px-6 py-5 space-y-4 text-sm text-gray-700">
          {introSteps.map(step => (
            <div key={step.label} className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-indigo-50 text-lg">{step.icon}</span>
              <div>
                <p className="font-semibold text-gray-900">{step.label}</p>
                <p className="text-gray-500 text-xs mt-0.5">{step.description}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="px-6 pb-6">
          <button
            onClick={handleClose}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            Compris, c'est parti
          </button>
        </div>
      </div>
    </div>
  )
}

// ── ModeratorInfoModal ────────────────────────────────────────────────────────
// H11 — explique le badge "vous êtes modérateur" affiché pendant le vote/prévote.

function ModeratorInfoModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-[110] p-4"
      onClick={onClose}>
      <div className="bg-white w-full max-w-sm shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
        onClick={e => e.stopPropagation()}>
        <div className="relative overflow-hidden bg-bleu-fonce px-6 py-5 text-center">
          <FondQuadrille cases={3} />
          <div className="relative">
          <p className="text-2xl mb-1">🎙️</p>
          <h2 className="font-sans text-xl font-bold text-creme tracking-[-0.01em]">Tu es modérateur</h2>
        <span aria-hidden="true" className="filet-spectre mx-auto mt-3 block w-12" />
          </div>
        </div>
        <div className="px-6 py-5 space-y-3 text-sm text-gray-700">
          <p>Tu es marqué·e comme modérateur pour cette séance. Au moment du débat, tu animeras une table plutôt que d'y participer comme un membre ordinaire.</p>
          <p className="text-gray-500 text-xs">Si tu n'es pas d'accord, ou si c'est une erreur, adresse-toi à l'administrateur de la séance.</p>
        </div>
        <div className="px-6 pb-6">
          <button
            onClick={onClose}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            Compris
          </button>
        </div>
      </div>
    </div>
  )
}

// ── PreVotingAnnounceModal ───────────────────────────────────────────────────
// G12 — annonce du vote à distance, affichée une seule fois par séance (localStorage),
// remplace l'ancienne bannière inline de PseudoForm (trop discrète / encombrante sur mobile)

interface PreVotingAnnounceModalProps {
  session: Session
  onClose: () => void
}

function PreVotingAnnounceModal({ session, onClose }: PreVotingAnnounceModalProps) {
  function handleClose() {
    localStorage.setItem(`ecclesia_prevoting_announce_${session.id}`, '1')
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-bleu-fonce/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-[110] p-4"
      onClick={handleClose}>
      <div className="bg-white w-full max-w-sm shadow-2xl flex flex-col overflow-hidden rounded-[12px] ring-1 ring-white/10 animate-entree"
        onClick={e => e.stopPropagation()}>
        <div className="relative overflow-hidden bg-amber-600 px-6 py-5 text-center">
          <FondQuadrille cases={3} />
          <div className="relative">
          <p className="text-2xl mb-1">🗳️</p>
          <h2 className="font-sans text-xl font-bold text-white tracking-[-0.01em]">Vote à distance ouvert</h2>
          <span aria-hidden="true" className="mx-auto mt-3 block h-0.5 w-12 bg-amber-200/80" />
          <p className="text-amber-50 text-xs mt-2">{titreSeance(session.title)}</p>
          </div>
        </div>
        <div className="px-6 py-5 space-y-3 text-sm text-gray-700">
          <p>Tu peux voter dès maintenant depuis chez toi.</p>
          <p>
            Si tu comptes venir au débat, <strong>retiens bien le nom et prénom</strong> que
            tu vas indiquer : ça te permettra de retrouver tes votes sur place.
          </p>
        </div>
        <div className="px-6 pb-6">
          <button
            onClick={handleClose}
            className="rounded-[8px] w-full py-3 px-4 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2"
          >
            Compris
          </button>
        </div>
      </div>
    </div>
  )
}

function EmptyAssertions({ canPropose, onPropose, noun = 'assertion' }: { canPropose: boolean; onPropose: () => void; noun?: 'assertion' | 'option' }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 text-center space-y-4">
      <div className="text-5xl">💭</div>
      <h2 className="font-sans text-xl font-bold text-bleu-fonce tracking-[-0.01em]">Aucune {noun} pour l'instant</h2>
      <p className="text-sm text-gray-500">
        Les {noun}s apparaîtront ici dès qu'elles seront approuvées.{canPropose ? ' Tu peux en proposer une !' : ''}
      </p>
      {canPropose && (
        <button
          onClick={onPropose}
          className="rounded-[8px] py-3 px-6 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
        >
          ✏️ Proposer une {noun}
        </button>
      )}
    </div>
  )
}

// ── VoteToolsPanel ────────────────────────────────────────────────────────────

interface VoteToolsPanelProps {
  session: Session
  onClose: () => void
  onOpenNotes: () => void
  onOpenModeratorClaim: () => void
  onOpenRename: () => void
  onOpenPairing: () => void
  onOpenEditEntry: () => void
}

function VoteToolsPanel({ session, onClose, onOpenNotes, onOpenModeratorClaim, onOpenRename, onOpenPairing, onOpenEditEntry }: VoteToolsPanelProps) {

  const infoUrl    = session.doc_info_url
  const summaryUrl = session.doc_summary_url
  const collabUrl  = session.doc_collab_url
  // Chantier 135 — pas de document collaboratif dans une séance d'association.
  const hasCollab  = !session.organization_id && !!(session.join_code || collabUrl)

  function handleCollabClick() {
    onClose()
    sessionStorage.setItem('ecclesia_collab_return', `#vote/${session.join_code}`)
    if (session.join_code) {
      window.location.hash = `#collab/${session.join_code}`
    } else if (collabUrl) {
      window.open(collabUrl, '_blank', 'noopener,noreferrer')
    }
  }

  const subLinkClass = 'flex items-center gap-3 px-5 py-2.5 w-full text-left text-sm text-gray-700 hover:bg-indigo-50/70 hover:text-bleu-fonce transition-colors focus:outline-none focus:bg-indigo-50/70'
  const linkClass    = 'flex items-center gap-3 px-5 py-3 w-full text-left text-sm text-anthracite hover:bg-indigo-50/70 hover:text-bleu-fonce transition-colors focus:outline-none focus:bg-indigo-50/70'
  const ExternalIcon = () => (
    <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline strokeLinecap="round" strokeLinejoin="round" points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" strokeLinecap="round" />
    </svg>
  )

  return (
    <>
      <div
        className="fixed inset-0 bg-bleu-fonce/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center z-50"
        onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      >
        <div className="bg-white w-full sm:max-w-xs shadow-2xl overflow-hidden rounded-t-[12px] sm:rounded-[12px] ring-1 ring-white/10 animate-entree">
          {/* Header */}
          <EnTeteFenetre titre={<>Outils</>} onClose={onClose} />

          {/* Documentation */}
          <div className="pt-3 pb-1 px-5">
            <p className="text-[11px] font-bold text-bleu-fonce/70 uppercase tracking-[0.16em]">Documentation</p>
          </div>
          {infoUrl && (
            <a href={infoUrl} target="_blank" rel="noopener noreferrer" className={subLinkClass} onClick={onClose}>
              <ExternalIcon />
              {DOC_INFO_LABEL}
            </a>
          )}
          {summaryUrl && (
            <a href={summaryUrl} target="_blank" rel="noopener noreferrer" className={subLinkClass} onClick={onClose}>
              <ExternalIcon />
              {DOC_SUMMARY_LABEL}
            </a>
          )}
          {hasCollab && (
            <button onClick={handleCollabClick} className={subLinkClass}>
              <ExternalIcon />
              Sources collaboratives
            </button>
          )}
          {/* Chantier 155 — sans objet dans un sondage (aucun débat). */}
          {showPedagogyDocs(sessionTypeOf(session)) && (
            <>
              <a href={DOC_REGLES_URL} target="_blank" rel="noopener noreferrer" className={subLinkClass} onClick={onClose}>
                <ExternalIcon />
                Règles du débat
              </a>
              <a href={DOC_BIAIS_URL} target="_blank" rel="noopener noreferrer" className={subLinkClass} onClick={onClose}>
                <ExternalIcon />
                Biais cognitifs
              </a>
              <a href={DOC_FALLACIES_URL} target="_blank" rel="noopener noreferrer" className={subLinkClass} onClick={onClose}>
                <ExternalIcon />
                Arguments fallacieux
              </a>
            </>
          )}

          <div className="mt-2 border-t border-bleu-fonce/10" />

          {/* Notes */}
          <button
            onClick={() => { onClose(); onOpenNotes() }}
            className={linkClass}
          >
            <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            Mes notes
          </button>

          {/* Chantier 73 — déclaration modérateur, déplacée ici depuis le header
              (trop apparent). Reste proposée même à un modérateur déjà déclaré :
              un second appel est sans effet côté serveur. */}
          {sessionTypeOf(session) !== 'poll' && (
          <button
            onClick={() => { onClose(); onOpenModeratorClaim() }}
            className={linkClass}
          >
            <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
            </svg>
            Me déclarer modérateur
          </button>
          )}

          {/* Chantier 93 — renommage libre : le nom est public pendant le débat.
              Chantier 116 — même modale, pour aussi faire réapparaître son code. */}
          <button
            onClick={() => { onClose(); onOpenRename() }}
            className={linkClass}
          >
            <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg>
            Changer mon nom / code
          </button>

          {/* Chantier 92 — vœu de table, en phase présentielle uniquement : c'est
              une préférence pour le calcul d'allocation, sans effet une fois les
              tables créées (chantier 115 — plus de rattachement en allocating/debating,
              voir « Changer de table » côté débat à la place). */}
          {session.phase === 'voting' && (
            <button
              onClick={() => { onClose(); onOpenPairing() }}
              className={linkClass}
            >
              <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
              Être avec un ami (facultatif)
            </button>
          )}

          {/* Chantier 150 — corriger ses réponses d'onboarding (enregistrable,
              ancienneté, actif/passif). Phase voting uniquement : ces réponses
              nourrissent l'allocation, qui les fige en `allocating`. Séance
              complète seulement — débat simple et sondage n'ont pas ce
              questionnaire, et une séance sans onboarding n'a rien à modifier. */}
          {session.phase === 'voting' && sessionTypeOf(session) === 'full' && session.onboarding_enabled && (
            <button
              onClick={() => { onClose(); onOpenEditEntry() }}
              className={linkClass}
            >
              <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>
              Modifier questionnaire d'entrée
            </button>
          )}

          <div className="pb-2" />
        </div>
      </div>

    </>
  )
}

// ── AllocatingEntryNotice ─────────────────────────────────────────────────────
// Chantier 61 — quelqu'un peut désormais s'inscrire pendant que l'organisateur
// forme les groupes. On le lui dit à l'entrée plutôt que de le laisser croire
// qu'il arrive à temps pour peser sur la répartition.

function AllocatingEntryNotice() {
  return (
    <div className="rounded-[8px] p-3 bg-amber-50 border border-amber-200 text-xs text-amber-800 text-center">
      Les groupes de débat sont en cours de formation. Tu peux quand même
      t'inscrire et voter, mais ton vote ne changera plus la répartition des tables.
    </div>
  )
}

// ── VotingEntryForm ───────────────────────────────────────────────────────────
// Formulaire unique pour les phases voting et allocating (chantier 61).
// Chantier 93 : nom TOUJOURS demandé, code de rappel en second champ.
//  · champ code vide  → inscription neuve (un code est remis à l'écran suivant) ;
//  · nom déjà pris    → PSEUDO_TAKEN_MESSAGE, il faut le code pour continuer ;
//  · nom + code       → reconnexion (la reprise par nom seul n'existe plus).
// Chantier 125 — le champ code était toujours visible à côté du pseudo, comme
// un second champ à remplir « si ça se trouve ». Masqué derrière une case à
// cocher, ouverte automatiquement (+ focus) si le pseudo tapé est déjà pris.

interface VotingEntryFormProps {
  session: Session
  onNewMember:  (member: SessionMember) => void  // nouveau membre → onboarding
  onConfirmed:  (member: SessionMember) => void  // reclaim → vérif onboarding → vote
}

function VotingEntryForm({ session, onNewMember, onConfirmed }: VotingEntryFormProps) {
  const [pseudoInput,  setPseudoInput]  = useState(() => lastNameStore.get())
  const [codeInput,    setCodeInput]    = useState('')
  const [useCode,      setUseCode]      = useState(false)
  const codeInputRef = useRef<HTMLInputElement>(null)
  const [loading,      setLoading]      = useState(false)
  const [error,        setError]        = useState<string | null>(null)
  // Chantier 73 — déclaration modérateur dès l'inscription/reclaim.
  const [asModerator,       setAsModerator]       = useState(false)
  const [moderatorPassword, setModeratorPassword] = useState('')
  const [moderatorError,    setModeratorError]    = useState<string | null>(null)
  // Écran de succès unifié : toujours affiché après un reclaim (comme avant),
  // et désormais aussi après une inscription neuve si la déclaration modérateur
  // a échoué (pour rendre l'échec visible avant de continuer).
  const [completed, setCompleted] = useState<{ member: SessionMember; isNew: boolean } | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const pseudo = pseudoInput.trim()
    const code   = useCode ? codeInput.trim() : ''
    if (!pseudo) return
    setError(null)
    setLoading(true)
    try {
      let member: SessionMember
      let isNew = false

      if (code) {
        // Reconnexion explicite : nom + code, les deux.
        member = await confirmAttendance(session.id, pseudo, code)
        lastNameStore.set(pseudo)
      } else {
        try {
          member = await registerSessionMember(session.id, pseudo)
          lastNameStore.set(pseudo)
          isNew = true
        } catch (regErr: unknown) {
          const msg = regErr instanceof Error ? regErr.message : ''
          if (msg.includes('Pseudo déjà pris')) {
            // Chantier 93 — plus de reprise automatique par le nom seul.
            // Chantier 125 — ouvrir directement le champ code plutôt que de
            // laisser deviner qu'il faut cocher la case au-dessus.
            setError(PSEUDO_TAKEN_MESSAGE)
            setUseCode(true)
            requestAnimationFrame(() => codeInputRef.current?.focus())
            return
          }
          throw regErr
        }
      }

      let modErr: string | null = null
      if (asModerator && moderatorPassword.trim()) {
        const result = await tryClaimModeratorStatus(session.id, moderatorPassword.trim(), member.pseudo, member)
        if (result.member) member = result.member
        else modErr = result.error
      }

      if (isNew && !modErr) {
        onNewMember(member)
      } else {
        setModeratorError(modErr)
        setCompleted({ member, isNew })
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur inattendue')
    } finally {
      setLoading(false)
    }
  }

  // Écran de succès — reclaim, ou inscription neuve dont la déclaration
  // modérateur a échoué (message visible avant de continuer).
  if (completed) {
    return (
      <div className="flex flex-col items-center">
        <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white p-6 shadow-sm animate-montee text-center space-y-5">
          <div className={`inline-flex items-center justify-center w-16 h-16 rounded-full ${moderatorError ? 'bg-amber-100' : 'bg-green-100'}`}>
            <span className="text-3xl">{moderatorError ? '⚠️' : '✅'}</span>
          </div>
          <div>
            <h1 className="font-sans text-2xl font-bold tracking-tight text-bleu-fonce">Bienvenue {completed.member.pseudo} !</h1>
            <p className="mt-2 text-sm text-gray-500">
              {completed.isNew ? 'Ton inscription est bien enregistrée.' : 'Tes votes ont bien été récupérés.'}
            </p>
            {moderatorError && (
              <p className="mt-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2">
                La déclaration modérateur a échoué : {moderatorError}
              </p>
            )}
          </div>
          <button
            onClick={() => (completed.isNew ? onNewMember(completed.member) : onConfirmed(completed.member))}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            Continuer
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center">
      <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white p-6 shadow-sm animate-montee space-y-6">
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-indigo-50 border border-indigo-200 mb-4">
            <span className="text-2xl">🏛️</span>
          </div>
          <h1 className="font-sans text-2xl font-bold tracking-tight text-bleu-fonce">Vote présentiel</h1>
        </div>

        {session.phase === 'allocating' && <AllocatingEntryNotice />}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-semibold text-anthracite mb-1.5">
              Prénom Nom
            </label>
            <input
              type="text"
              value={pseudoInput}
              onChange={e => setPseudoInput(e.target.value)}
              placeholder="Prénom Nom"
              maxLength={40}
              required
              autoFocus
              className="rounded-[8px] w-full px-4 py-3 bg-white border border-bleu-fonce/20 text-sm text-anthracite placeholder:text-anthracite/40 focus:outline-none focus:border-bleu-fonce focus:ring-2 focus:ring-bleu-clair/40"
            />
            <p className="text-xs text-gray-500 mt-1.5">
              {PSEUDO_PUBLIC_NOTICE}
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm text-gray-700 select-none">
            <input
              type="checkbox"
              checked={useCode}
              onChange={e => {
                setUseCode(e.target.checked)
                if (!e.target.checked) setCodeInput('')
              }}
              className="w-4 h-4 border-bleu-fonce/20 text-indigo-600 focus:border-bleu-fonce focus:ring-bleu-clair/40"
            />
            J'ai déjà un code de rappel
          </label>

          {useCode && (
            <div>
              <label className="block text-sm font-semibold text-anthracite mb-1.5">
                Code de rappel (4 chiffres)
              </label>
              <input
                ref={codeInputRef}
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={codeInput}
                onChange={e => setCodeInput(e.target.value.replace(/\D/g, ''))}
                placeholder="_ _ _ _"
                autoFocus
                className="rounded-[8px] w-full px-4 py-3 bg-white border border-bleu-fonce/20 text-lg font-bold text-bleu-fonce text-center tracking-[0.5em] placeholder:text-anthracite/30 focus:outline-none focus:border-bleu-fonce focus:ring-2 focus:ring-bleu-clair/40 tabular-nums"
              />
              <p className="text-xs text-gray-500 mt-1.5">
                Tu as déjà voté à distance, ou tu changes d'appareil ? Entre ton nom
                <strong> et </strong>ton code.
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-[8px] p-3 bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          <ModeratorDeclareField
            checked={asModerator}
            onCheckedChange={setAsModerator}
            password={moderatorPassword}
            onPasswordChange={setModeratorPassword}
          />

          <button
            type="submit"
            disabled={loading || !pseudoInput.trim()}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            {loading ? 'Connexion…' : 'Continuer'}
          </button>
        </form>
      </div>
    </div>
  )
}

// ── AttendanceConfirmScreen ───────────────────────────────────────────────────

interface AttendanceConfirmScreenProps {
  session: Session
  pseudo: string
  mode: 'known_user' | 'reclaim'
  onConfirmed: (member: SessionMember) => void
  onContinueRemote: () => void
  onSwitchToReclaim: () => void
  onChangePseudo: () => void
}

function AttendanceConfirmScreen({
  session,
  pseudo,
  mode,
  onConfirmed,
  onContinueRemote,
  onSwitchToReclaim,
  onChangePseudo,
}: AttendanceConfirmScreenProps) {
  // Chantier 93 — nom ET code, les deux ensemble.
  const [reclaimInput, setReclaimInput] = useState(() => lastNameStore.get())
  const [reclaimCodeInput, setReclaimCodeInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Chantier 73 — déclaration modérateur dès la confirmation de présence.
  const [asModerator,       setAsModerator]       = useState(false)
  const [moderatorPassword, setModeratorPassword] = useState('')
  const [moderatorError,    setModeratorError]    = useState<string | null>(null)
  const [pendingConfirmed,  setPendingConfirmed]  = useState<SessionMember | null>(null)

  // Ne lève jamais : un mot de passe erroné ne doit pas bloquer la confirmation
  // de présence elle-même (voir tryClaimModeratorStatus).
  async function tryClaimIfChecked(member: SessionMember): Promise<{ member: SessionMember; error: string | null }> {
    if (!asModerator || !moderatorPassword.trim()) return { member, error: null }
    const result = await tryClaimModeratorStatus(session.id, moderatorPassword.trim(), member.pseudo)
    return result.member ? { member: result.member, error: null } : { member, error: result.error }
  }

  async function handleKnownUserConfirm() {
    setError(null)
    setLoading(true)
    try {
      // L'identité est connue par user_id — pas besoin de pseudo ni code
      const confirmed = await confirmAttendance(session.id)
      const { member, error: modErr } = await tryClaimIfChecked(confirmed)
      if (modErr) {
        setModeratorError(modErr)
        setPendingConfirmed(member)
      } else {
        onConfirmed(member)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur inattendue')
    } finally {
      setLoading(false)
    }
  }

  async function handleContinueRemoteClick() {
    setError(null)
    setLoading(true)
    try {
      await onContinueRemote()
    } finally {
      setLoading(false)
    }
  }

  async function handleReclaimConfirm() {
    const val  = reclaimInput.trim()
    const code = reclaimCodeInput.trim()
    if (!val || !code) return
    setError(null)
    setLoading(true)
    try {
      const raw = await confirmAttendance(session.id, val, code)
      lastNameStore.set(val)
      const { member, error: modErr } = await tryClaimIfChecked(raw)
      if (modErr) {
        setModeratorError(modErr)
        setPendingConfirmed(member)
      } else {
        onConfirmed(member)
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur inattendue')
    } finally {
      setLoading(false)
    }
  }

  if (pendingConfirmed) {
    return (
      <div className="flex flex-col items-center">
        <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white p-6 shadow-sm animate-montee text-center space-y-5">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-amber-100">
            <span className="text-3xl">⚠️</span>
          </div>
          <div>
            <h1 className="font-sans text-2xl font-bold tracking-tight text-bleu-fonce">Présence confirmée</h1>
            <p className="mt-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2">
              La déclaration modérateur a échoué : {moderatorError}
            </p>
          </div>
          <button
            onClick={() => onConfirmed(pendingConfirmed)}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            Continuer
          </button>
        </div>
      </div>
    )
  }

  const moderatorField = (
    <ModeratorDeclareField
      checked={asModerator}
      onCheckedChange={setAsModerator}
      password={moderatorPassword}
      onPasswordChange={setModeratorPassword}
    />
  )

  const header = (
    <div className="text-center">
      <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-indigo-50 border border-indigo-200 mb-4">
        <span className="text-2xl">🏛️</span>
      </div>
      <h1 className="font-sans text-2xl font-bold tracking-tight text-bleu-fonce">Vote présentiel</h1>
      {session.phase === 'allocating' && (
        <div className="mt-4 text-left"><AllocatingEntryNotice /></div>
      )}
    </div>
  )

  // ── Mode known_user : identité connue sur cet appareil ───────────
  if (mode === 'known_user') {
    return (
      <div className="flex flex-col items-center">
        <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white p-6 shadow-sm animate-montee space-y-6">
          {header}

          <div className="rounded-[12px] bg-white border border-bleu-fonce/10 p-5 space-y-3 text-center">
            <p className="text-sm text-gray-500">Tu avais voté à distance sous le nom</p>
            <p className="font-sans text-2xl font-bold text-bleu-fonce tracking-[-0.01em]">{pseudo}</p>
            <p className="text-sm text-gray-600 font-medium">Es-tu présent(e) au débat aujourd'hui ?</p>
          </div>

          {error && (
            <div className="rounded-[8px] p-3 bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
          )}

          {moderatorField}

          <div className="space-y-2">
            <button
              onClick={handleKnownUserConfirm}
              disabled={loading}
              className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
            >
              {loading ? 'Confirmation…' : '✓ Oui, je suis présent(e)'}
            </button>
            <button
              onClick={handleContinueRemoteClick}
              disabled={loading}
              className="rounded-[8px] w-full py-3 px-4 bg-white border border-bleu-fonce/20 hover:border-bleu-fonce/40 hover:bg-bleu-fonce/[0.04] disabled:opacity-60 text-bleu-fonce text-sm font-semibold transition-colors"
            >
              {loading ? 'Un instant…' : 'Non, je continue à voter à distance'}
            </button>
            <button
              onClick={onSwitchToReclaim}
              className="rounded-[8px] w-full py-2.5 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              Ce n'est pas moi / utiliser un autre compte
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Mode reclaim : nouvel appareil, pseudo ou code ────────────────
  return (
    <div className="flex flex-col items-center">
      <div className="w-full rounded-[12px] border border-bleu-fonce/10 bg-white p-6 shadow-sm animate-montee space-y-6">
        {header}

        <div className="rounded-[8px] bg-indigo-50 border border-indigo-200 p-3 text-sm text-indigo-800 text-center">
          Retrouve ton profil avec <strong>ton nom et prénom</strong> et <strong>ton code de rappel</strong> : les deux sont nécessaires.
        </div>

        <div className="rounded-[12px] bg-white border border-bleu-fonce/10 p-5 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-anthracite mb-1.5">Prénom Nom</label>
            <input
              type="text"
              value={reclaimInput}
              onChange={e => setReclaimInput(e.target.value)}
              placeholder="Ton nom et prénom…"
              maxLength={40}
              autoFocus
              className="rounded-[8px] w-full px-4 py-3 bg-white border border-bleu-fonce/20 text-sm text-anthracite placeholder:text-anthracite/40 focus:outline-none focus:border-bleu-fonce focus:ring-2 focus:ring-bleu-clair/40"
            />
          </div>

          <div>
            <label className="block text-sm font-semibold text-anthracite mb-1.5">Code de rappel (4 chiffres)</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={reclaimCodeInput}
              onChange={e => setReclaimCodeInput(e.target.value.replace(/\D/g, ''))}
              placeholder="_ _ _ _"
              className="rounded-[8px] w-full px-4 py-3 bg-white border border-bleu-fonce/20 text-lg font-bold text-bleu-fonce text-center tracking-[0.5em] placeholder:text-anthracite/30 focus:outline-none focus:border-bleu-fonce focus:ring-2 focus:ring-bleu-clair/40 tabular-nums"
            />
            <p className="text-xs text-gray-500 mt-1.5">
              Perdu ? L'organisateur, ou le modérateur de ta table, peut t'en redonner un.
            </p>
          </div>

          {error && (
            <div className="rounded-[8px] p-3 bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
          )}
        </div>

        {moderatorField}

        <div className="space-y-2">
          <button
            onClick={handleReclaimConfirm}
            disabled={loading || !reclaimInput.trim() || !reclaimCodeInput.trim()}
            className="rounded-[8px] w-full py-3 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-bleu-clair focus-visible:ring-offset-2"
          >
            {loading ? 'Recherche…' : 'Retrouver mes votes'}
          </button>
          <button
            onClick={onChangePseudo}
            className="rounded-[8px] w-full py-2.5 text-sm text-gray-500 hover:text-gray-700 transition-colors"
          >
            Je n'ai ni l'un ni l'autre, créer un nouveau profil
          </button>
        </div>
      </div>
    </div>
  )
}
