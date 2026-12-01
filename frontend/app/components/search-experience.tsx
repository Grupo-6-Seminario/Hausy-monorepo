'use client';

import { ArrowRight, ArrowUpLeft, Check, List, Menu, Plus, Square, X } from 'lucide-react';
import {
  KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type {
  AgentResponse,
  ClarificationQuestion,
  Listing,
  Qualification,
  Relaxation,
  Requirement,
} from '@/lib/types';
import {
  FactsContext,
  parseFacts,
  useEligibilityFacts,
} from '@/lib/eligibility-facts';
import { stableListingID } from '@/lib/contact-intent';
import { criteria, type Criterion } from '@/lib/listing-labels';
import { searchingPhrases } from '@/lib/inquiry';
import { PHONE, useMediaQuery } from '@/lib/media';
import { readTurn } from '@/lib/read-turn';
import { wasSignedIn } from '@/lib/session-hint';
import type { Snap } from '@/lib/sheet-snap';
import {
  clearSituation,
  isQualification,
  loadSituation,
  saveSituation,
  skipSituation,
} from '@/lib/situation-storage';
import { toggleTheme } from '@/lib/theme';
import { cn, prefersReducedMotion } from '@/lib/utils';
import { morph } from '@/lib/view-transition';

import { AgentReply, useDrainedText } from './agent-reply';
import { BrandLink } from './brand-link';
import { ColumnResizer } from './column-resizer';
import { ConversationSheet, SheetSummary } from './conversation-sheet';
import { LandingDiscovery, LandingFunnel } from './landing-discovery';
import { PromptLuminary } from './prompt-luminary';
import {
  AnswerActions,
  type ListingAnswer,
  ListingQuestions,
  verdictOf,
} from './listing-question';
import { contactLabel } from './property-card';
import { PropertyList } from './property-list';
import { QualificationPanel } from './qualification-panel';
import {
  ChatInterview,
  interviewOrder,
  SituationChips,
  situationChipCount,
} from './chat-interview';
import { SituationInterview, summarizeSituation } from './situation-interview';
import { ThemeToggle } from './theme-toggle';

// Neighborhoods the committed catalog covers, so an example never starts empty.
const exampleQueries = [
  {
    label: '2 amb en Palermo, con luz',
    query:
      'Busco 2 ambientes en Palermo con mucha luz natural. Puedo estirar un poco el presupuesto si vale la pena.',
  },
  {
    label: 'Home office y Subte D',
    query:
      'Trabajo desde casa y necesito mucha luz natural, silencio y estar cerca del Subte D.',
  },
  {
    label: 'Con mascota en Congreso',
    query:
      'Busco un departamento en Congreso que acepte mascotas, con balcón si es posible.',
  },
];

type SearchState = 'idle' | 'loading';
const chatStorageKey = 'hausy-browser-chat';
const queryStorageKey = 'hausy-browser-query';
const pendingStorageKey = 'hausy-browser-pending';

// What the stream reported about a turn's search, for its progress lines.
interface Progress {
  understood: string[];
  found: number;
  refused: number;
}

// A turn sent from a chip's × (or its "Deshacer", to restore it): the
// requirements it sends, and whether the backend refused the change.
interface Removal extends Criterion {
  restore?: boolean;
  failed?: boolean;
}

// One message and its reply. A turn is added pending when it is sent and the
// same entry completes, so its element is never replaced.
interface ConversationTurn {
  id: number;
  query: string;
  // The streamed text while pending; the final reply once done.
  reply: string;
  pending: boolean;
  progress?: Progress;
  removal?: Removal;
  // Sent again as it was, because the situation changed.
  situation?: boolean;
  // A question about one card, which the search keeps as it is.
  about?: ListingRef;
}

interface ListingRef {
  listingId: string;
  rank: number;
  street: string;
}

interface SendOptions {
  returnFocus?: boolean;
  removal?: Removal;
  situation?: boolean;
  about?: ListingRef;
}

const failedSearch = 'No pudimos buscar. Probá de nuevo';
const failedQuestion = 'No pudimos leer el aviso. Probá de nuevo';

const isEmpty = (q: Qualification) => Object.keys(q).length === 0;
// The same answers, whatever their order.
const sameQualification = (a: Qualification, b: Qualification) => {
  const key = (q: Qualification) =>
    Object.entries(q)
      .filter(([, values]) => values.length > 0)
      .map(([fact, values]) => `${fact}=${values.toSorted().join(',')}`)
      .toSorted()
      .join(';');
  return key(a) === key(b);
};

// A failure the backend explained in its own words, with its stable code;
// anything else (a dropped connection, an unreadable answer) gets
// `failedSearch`, never the browser's.
class TurnFailed extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

function progressOf(payload: AgentResponse): Progress {
  return {
    understood: criteria(payload.requirements ?? []).map((chip) => chip.label),
    found: payload.listings?.length ?? 0,
    refused: payload.hidden_ineligible ?? 0,
  };
}

function withTurn(
  turns: ConversationTurn[],
  id: number,
  change: (turn: ConversationTurn) => ConversationTurn,
) {
  return turns.map((turn) => (turn.id === id ? change(turn) : turn));
}

// A turn completes with the final reply, which replaces what was streamed.
function finished(turn: ConversationTurn, payload: AgentResponse) {
  return {
    ...turn,
    pending: false,
    reply: payload.reply || '',
    progress: turn.progress ?? progressOf(payload),
  };
}

// Brings the card a reply names ("#2") into view and marks it for a moment.
// From the phone's sheet, which lowers and leaves the reference behind,
// focus goes to the card.
function showCard(card: HTMLElement | null, { focus = false } = {}) {
  if (!card) return;
  card.scrollIntoView({
    behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    block: 'center',
  });
  card.setAttribute('data-highlighted', '');
  window.setTimeout(() => card.removeAttribute('data-highlighted'), 600);
  if (focus) {
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
  }
}

// The card a listing id names, wherever the list put it.
function cardOf(listingId: string) {
  return document.querySelector<HTMLElement>(
    `article[data-listing="${CSS.escape(listingId)}"]`,
  );
}

// The lines a turn's progress shows, the current one last.
function progressLines(progress?: Progress): string[] {
  if (!progress) return ['Buscando en avisos de CABA'];
  return [
    progress.understood.length > 0
      ? `Entendí: ${progress.understood.join(' · ')}`
      : null,
    `${progress.found} ${progress.found === 1 ? 'aviso' : 'avisos'}${
      progress.refused > 0
        ? ` · ${progress.refused} ${progress.refused === 1 ? 'no acepta' : 'no aceptan'} tu situación`
        : ''
    }`,
  ].filter((line) => line !== null);
}

// The reply's first line of text, plain, for the sheet's peek: past its
// headings ("## Mi lectura") unless there is nothing else.
function firstLine(reply: string): string {
  const lines = reply
    .split('\n')
    .map((text) => text.trim())
    .filter((text) => text && !/^-{3,}$/.test(text));
  const line = lines.find((text) => !/^#+\s/.test(text)) ?? lines[0] ?? '';
  return line.replace(/^(#+|[-*]|\d+\.)\s+/, '').replaceAll('**', '');
}

// The page passes the catalog it loaded on the server (the endpoint's body),
// so every part of the search that reads the form's questions has them at
// once; without it, each asks the one shared request.
export function SearchExperience({ initialFacts }: { initialFacts?: unknown }) {
  const facts = useMemo(
    () => (initialFacts ? parseFacts(initialFacts) : null),
    [initialFacts],
  );
  return (
    <FactsContext value={facts}>
      <SearchWorkspace />
    </FactsContext>
  );
}

function SearchWorkspace() {
  const factsState = useEligibilityFacts();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  // The message a failed send can resend with "Reintentar".
  const [retry, setRetry] = useState<{ query: string } | null>(null);
  const [state, setState] = useState<SearchState>('idle');
  const [listings, setListings] = useState<Listing[]>([]);
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [relaxations, setRelaxations] = useState<Relaxation[]>([]);
  const [hiddenIneligible, setHiddenIneligible] = useState(0);
  const [ineligible, setIneligible] = useState<Listing[]>([]);
  // The qualification the shown verdicts were assessed against: the form can
  // change before the next search, and the cards must not follow it.
  const [searchedQualification, setSearchedQualification] =
    useState<Qualification>({});
  // The form a clarification shows before the first results, open until used.
  const [qualificationOpen, setQualificationOpen] = useState(true);
  const [qualification, setQualification] = useState<Qualification>({});
  // Read inside startSearch without re-registering the WebMCP tool.
  const qualificationRef = useRef<Qualification>({});
  // The account answered with saved answers, so confirmed ones go back to it.
  const [signedIn, setSignedIn] = useState(false);
  // The Entrevista breve; `first` when it offered itself after a search. `n`
  // starts each opening from the answers declared at that moment; `ask` is
  // the whole interview, or the one fact a chip asks again.
  const [interview, setInterview] = useState({
    open: false,
    first: false,
    n: 0,
    ask: interviewOrder,
  });
  // It offers itself after the first results of a page, never again.
  const interviewOfferedRef = useRef(false);
  const situationLineRef = useRef<HTMLButtonElement>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [clarification, setClarification] =
    useState<ClarificationQuestion | null>(null);
  const [selectedChoices, setSelectedChoices] = useState<string[]>([]);
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherAnswer, setOtherAnswer] = useState('');
  // Where the phone's conversation sheet rests.
  const [snap, setSnap] = useState<Snap>('peek');
  // On a phone, the turn whose answer the sheet shows alone, at half.
  const [answerView, setAnswerView] = useState<number | null>(null);
  const phone = useMediaQuery(PHONE);

  const shellRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  // A browser chat survives a reload; a new search explicitly clears it.
  const sessionRef = useRef('');
  const turnIDRef = useRef(0);
  const isWorking = state === 'loading';
  const isWorkspace = hasSearched || isWorking || clarification !== null;
  const latest = turns.at(-1);
  const pending = latest?.pending ? latest : undefined;
  // The clarification card shows until an answer is on its way.
  const asking = clarification !== null && !pending;
  // A follow-up keeps the shown list, marked stale until its results arrive.
  const updating = hasSearched && pending !== undefined && !pending.progress;
  // With results on the page, a phone moves the conversation to its sheet.
  const sheetActive = isWorkspace && (hasSearched || pending !== undefined);
  const sheetOn = phone && sheetActive;
  const sheetStatus = !latest
    ? 'Tu búsqueda'
    : latest.pending && !latest.reply
      ? (progressLines(latest.progress).at(-1) ?? '')
      : firstLine(latest.reply);


  useEffect(() => {
    return () => requestRef.current?.abort();
  }, []);

  useEffect(() => {
    const saved = window.sessionStorage.getItem(chatStorageKey);
    if (!saved) return;
    sessionRef.current = saved;
    const controller = new AbortController();
    void fetch(`/api/agent?session_id=${encodeURIComponent(saved)}`, {
      signal: controller.signal,
    })
      .then(
        async (response) =>
          (await response.json()) as { clarification?: ClarificationQuestion },
      )
      .then((payload: { clarification?: ClarificationQuestion }) => {
        if (!controller.signal.aborted && payload.clarification) {
          setClarification(payload.clarification);
          setQualificationOpen(false);
        } else if (
          !controller.signal.aborted &&
          window.sessionStorage.getItem(pendingStorageKey)
        ) {
          setQuery(window.sessionStorage.getItem(queryStorageKey) || '');
          setError(
            'La pregunta anterior ya no está disponible. Podés editar la búsqueda y volver a enviarla.',
          );
          window.sessionStorage.removeItem(pendingStorageKey);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // The one way the qualification changes: the next request carries it and
  // this device keeps it, or forgets it once nothing is declared.
  const applyQualification = useCallback((next: Qualification) => {
    qualificationRef.current = next;
    setQualification(next);
    if (isEmpty(next)) clearSituation();
    else saveSituation(next);
  }, []);

  // What this device kept comes back with the page, unless something was
  // already declared. A signed-in account's answers replace it.
  useEffect(() => {
    const { data } = loadSituation();
    if (data && isEmpty(qualificationRef.current)) {
      qualificationRef.current = data;
      setQualification(data);
      setQualificationOpen(false);
    }
    if (!wasSignedIn()) return;
    const controller = new AbortController();
    fetch('/api/me/qualification', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const saved: unknown = await response.json();
        if (!isQualification(saved)) return;
        setSignedIn(true);
        if (!isEmpty(saved)) applyQualification(saved);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [applyQualification]);

  // After the first results of a page, with nothing declared here or in the
  // conversation, the interview offers itself, unless "Saltar" is remembered.
  const offerInterview = useCallback((payload: AgentResponse) => {
    if (interviewOfferedRef.current) return;
    interviewOfferedRef.current = true;
    if (
      isEmpty(qualificationRef.current) &&
      isEmpty(payload.qualification ?? {}) &&
      !loadSituation().skipped
    ) {
      // One opened while the search ran keeps its question.
      setInterview((current) =>
        current.open
          ? current
          : { open: true, first: true, n: current.n + 1, ask: interviewOrder },
      );
    }
  }, []);

  const showResults = useCallback((payload: AgentResponse) => {
    setListings(payload.listings || []);
    setRequirements(payload.requirements || []);
    setRelaxations(payload.relaxations || []);
    setHiddenIneligible(payload.hidden_ineligible ?? 0);
    setIneligible(payload.ineligible ?? []);
    setSearchedQualification(payload.qualification ?? {});
    setHasSearched(true);
  }, []);

  // Streams one turn's answer into its entry: the results with their
  // progress lines, then the reply as it is written.
  const readInto = useCallback(
    (id: number, response: Response) =>
      readTurn(response, {
        onResults(partial) {
          showResults(partial);
          setTurns((current) =>
            withTurn(current, id, (turn) => ({
              ...turn,
              progress: progressOf(partial),
            })),
          );
        },
        onReply: (delta) =>
          setTurns((current) =>
            withTurn(current, id, (turn) => ({
              ...turn,
              reply: turn.reply + delta,
            })),
          ),
      }),
    [showResults],
  );

  const startSearch = useCallback(
    async (
      nextQuery: string,
      { returnFocus = false, removal, situation, about }: SendOptions = {},
    ) => {
      const normalizedQuery = nextQuery.trim();
      if (!normalizedQuery) {
        setError('Contanos al menos una necesidad o preferencia.');
        setState('idle');
        if (returnFocus) inputRef.current?.focus();
        return Promise.reject(new Error('La consulta no puede estar vacía.'));
      }

      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      const id = ++turnIDRef.current;
      const dropTurn = () =>
        setTurns((current) => current.filter((turn) => turn.id !== id));

      sessionRef.current ||= `browser-${crypto.randomUUID()}`;
      window.sessionStorage.setItem(chatStorageKey, sessionRef.current);
      if (!removal && !about) {
        window.sessionStorage.setItem(queryStorageKey, normalizedQuery);
      }
      try {
        const send = () => {
          setError('');
          setRetry(null);
          setState('loading');
          setQualificationOpen(false);
          setTurns((current) => [
            ...current,
            {
              id,
              query: normalizedQuery,
              reply: '',
              pending: true,
              removal,
              situation,
              about,
            },
          ]);
          const phone =
            shellRef.current?.dataset.sheet !== undefined &&
            window.matchMedia?.(PHONE).matches;
          // A question about a card keeps what the composer holds, and on a
          // phone the sheet opens to half on its answer alone.
          if (about) {
            if (phone) {
              setAnswerView(id);
              setSnap('half');
            }
            return;
          }
          setQuery('');
          setAnswerView(null);
          // A follow-up lifts the phone's sheet to half once, so its progress
          // shows; the reader can lower it again while it runs.
          if (phone) {
            setSnap((current) => (current === 'peek' ? 'half' : current));
          }
        };
        // Only the landing's exit is a view transition, and the request waits
        // for it: its results render into the new view. Read from the page:
        // this callback outlives the render it came from.
        if (shellRef.current?.dataset.view === 'welcome') await morph(send);
        else send();
        const sent = qualificationRef.current;
        const response = await fetch('/api/agent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/x-ndjson',
          },
          // A chip's change goes as the requirements themselves, so no model
          // reinterprets it; the bubble only words it.
          body: JSON.stringify({
            session_id: sessionRef.current,
            ...(removal
              ? {
                  [removal.restore ? 'restore' : 'remove']:
                    removal.requirements,
                }
              : {
                  message: normalizedQuery,
                  ...(about ? { listing_id: about.listingId } : {}),
                }),
            qualification: sent,
          }),
          signal: controller.signal,
        });
        const payload = await readInto(id, response);
        if (
          !response.ok ||
          (!payload.reply && !payload.listings && !payload.clarification)
        ) {
          throw payload.error ? new TurnFailed(payload.error, payload.code) : new Error();
        }

        if (payload.clarification) {
          dropTurn();
          setClarification(payload.clarification);
          window.sessionStorage.setItem(pendingStorageKey, '1');
          setSelectedChoices([]);
          setOtherOpen(false);
          setState('idle');
          return { status: 'clarification', question: payload.clarification };
        }

        window.sessionStorage.removeItem(pendingStorageKey);
        showResults(payload);
        setTurns((current) =>
          withTurn(current, id, (turn) => finished(turn, payload)),
        );
        setState('idle');
        if (returnFocus) inputRef.current?.focus();
        if (!about) offerInterview(payload);

        return {
          status: 'complete',
          query: normalizedQuery,
          reply: payload.reply || '',
          listings: payload.listings || [],
        };
      } catch (cause) {
        if (removal && !controller.signal.aborted) {
          // A refused chip change stays in the log, saying so; the chip is
          // still there to try again.
          setTurns((current) =>
            withTurn(current, id, (turn) => ({
              ...turn,
              pending: false,
              reply: '',
              removal: { ...removal, failed: true },
            })),
          );
          setState('idle');
          throw cause;
        }
        dropTurn();
        if (controller.signal.aborted) throw cause;
        if (about) {
          // Retrying from the composer would send it as a search.
          setAnswerView(null);
          // Only a card gone from the search and the rate limit say more than
          // that it failed: retrying at once would fail again.
          setError(
            cause instanceof TurnFailed &&
              (cause.code === 'stale_listing' || cause.code === 'rate_limited')
              ? cause.message
              : failedQuestion,
          );
          setState('idle');
          throw cause;
        }
        setError(cause instanceof TurnFailed ? cause.message : failedSearch);
        setRetry({ query: normalizedQuery });
        setQuery(normalizedQuery);
        setState('idle');
        if (returnFocus) inputRef.current?.focus();
        throw cause;
      } finally {
        if (requestRef.current === controller) requestRef.current = null;
      }
    },
    [offerInterview, readInto, showResults],
  );

  async function answerClarification(answer: {
    question_id: string;
    selected?: string[];
    other?: string;
    action?: string;
  }) {
    if (!clarification || isWorking) return;
    const original = clarification;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    // An answer joins the conversation as the request it clarifies; editing
    // sends nothing new to read.
    const id = answer.action === 'edit' ? null : ++turnIDRef.current;
    const dropTurn = () =>
      setTurns((current) => current.filter((turn) => turn.id !== id));
    setState('loading');
    setError('');
    if (id !== null) {
      setTurns((current) => [
        ...current,
        {
          id,
          query: original.request || original.source,
          reply: '',
          pending: true,
        },
      ]);
    }
    try {
      const sent = qualificationRef.current;
      const response = await fetch('/api/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
        },
        body: JSON.stringify({
          session_id: sessionRef.current,
          answer,
          qualification: sent,
        }),
        signal: controller.signal,
      });
      const payload =
        id === null
          ? await readTurn(response, { onResults() {}, onReply() {} })
          : await readInto(id, response);
      if (!response.ok || payload.error) {
        throw payload.error ? new TurnFailed(payload.error) : new Error();
      }
      if (answer.action === 'edit') {
        setClarification(null);
        window.sessionStorage.removeItem(pendingStorageKey);
        setQuery(original.request || '');
        setState('idle');
        inputRef.current?.focus();
        return;
      }
      if (payload.clarification) {
        dropTurn();
        setClarification(payload.clarification);
        window.sessionStorage.setItem(pendingStorageKey, '1');
        setSelectedChoices([]);
        setOtherOpen(Boolean(payload.clarification_hint));
        if (!payload.clarification_hint) setOtherAnswer('');
        setError(payload.clarification_hint || '');
      } else if (id !== null) {
        setClarification(null);
        window.sessionStorage.removeItem(pendingStorageKey);
        showResults(payload);
        setTurns((current) =>
          withTurn(current, id, (turn) => finished(turn, payload)),
        );
        offerInterview(payload);
      }
      setState('idle');
    } catch (cause) {
      dropTurn();
      if (controller.signal.aborted) return;
      setError(cause instanceof TurnFailed ? cause.message : failedSearch);
      setState('idle');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  useEffect(() => {
    const context = document.modelContext;
    if (!context?.registerTool) return;

    const lifecycle = new AbortController();
    const registration = context.registerTool(
      {
        name: 'search_properties',
        title: 'Buscar propiedades',
        description:
          'Ejecuta la búsqueda con requisitos y preferencias en lenguaje natural y actualiza los resultados visibles en pantalla.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1 },
          },
          required: ['query'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: false },
        execute(input: unknown) {
          if (
            typeof input !== 'object' ||
            input === null ||
            !('query' in input) ||
            typeof input.query !== 'string'
          ) {
            throw new Error('Se requiere una consulta de texto.');
          }
          return startSearch(input.query);
        },
      },
      { signal: lifecycle.signal },
    );

    void Promise.resolve(registration).catch(() => lifecycle.abort());
    return () => lifecycle.abort();
  }, [startSearch]);

  function handleSubmit(event: { preventDefault(): void }) {
    event.preventDefault();
    if (isWorking) return;
    void startSearch(query, { returnFocus: true }).catch(() => undefined);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (isWorking) return;
    void startSearch(query, { returnFocus: true }).catch(() => undefined);
  }

  function stopSearch() {
    requestRef.current?.abort();
    setQuery(pending?.query ?? '');
    setTurns((current) => current.filter((turn) => !turn.pending));
    setState('idle');
    inputRef.current?.focus();
  }

  // A chip's × removes its requirements (a merged range chip carries both
  // bounds). The bubble words it as the backend's conversation does. Focus
  // moves to a neighbouring chip, or the composer, since this one leaves.
  function removeCriterion(chip: Criterion, button: HTMLButtonElement) {
    if (isWorking) return;
    const item = button.closest('li');
    const neighbour = (
      item?.nextElementSibling ?? item?.previousElementSibling
    )?.querySelector('button');
    (neighbour ?? inputRef.current)?.focus();
    void startSearch(`Quito la condición «${chip.label}»`, {
      removal: { label: chip.label, requirements: chip.requirements },
    }).catch(() => undefined);
  }

  function undoRemoval(removal: Removal) {
    if (isWorking) return;
    void startSearch(`Vuelvo a sumar «${removal.label}»`, {
      removal: {
        label: removal.label,
        requirements: removal.requirements,
        restore: true,
      },
    }).catch(() => undefined);
  }

  // A fresh backend session, so the planner stops reading the earlier search.
  // The qualification stays: it describes the searcher, not the search.
  function forgetSearch() {
    requestRef.current?.abort();
    sessionRef.current = '';
    window.sessionStorage.removeItem(chatStorageKey);
    window.sessionStorage.removeItem(queryStorageKey);
    window.sessionStorage.removeItem(pendingStorageKey);
    setClarification(null);
    setTurns([]);
    setListings([]);
    setRequirements([]);
    setRelaxations([]);
    setHiddenIneligible(0);
    setIneligible([]);
    setSearchedQualification({});
    setHasSearched(false);
    setAnswerView(null);
    setQuery('');
    setError('');
    setRetry(null);
    setState('idle');
  }

  function startOver() {
    forgetSearch();
    inputRef.current?.focus();
  }

  function applyExample(example: string) {
    setQuery(example);
    setError('');
    inputRef.current?.focus();
  }

  // The header's count: the results from the top, the sheet out of the way.
  function showSelection() {
    setSnap('peek');
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }

  // "Cómo funciona" lives on the landing: from the results it starts over
  // first; on the landing the menu just closes.
  function showHowItWorks() {
    document.getElementById('header-menu')?.hidePopover?.();
    if (isWorkspace) forgetSearch();
    requestAnimationFrame(() =>
      document.getElementById('como-funciona')?.scrollIntoView(),
    );
  }

  function referToCard(rank: number) {
    setAnswerView(null);
    if (sheetOn) setSnap('peek');
    showCard(document.getElementById(`propiedad-${rank}`), { focus: sheetOn });
  }

  // "Volver a la propiedad": the card, with the focus on it. By id, since a
  // later search may have moved it.
  function backToCard(listingId: string) {
    setAnswerView(null);
    if (sheetOn) setSnap('peek');
    showCard(cardOf(listingId), { focus: true });
  }

  function askAboutListing(listing: Listing, question: string, street: string) {
    const listingId = stableListingID(listing);
    if (!listingId || isWorking) return;
    void startSearch(question, {
      about: { listingId, rank: listing.rank ?? 0, street },
    }).catch(() => undefined);
  }

  // From the card back to its whole answer, with the focus on it; on a phone
  // the sheet opens to half on that answer alone. The sheet renders before
  // the focus moves: folded, its content is inert.
  function showAnswer(listingId: string) {
    const turn = turns.findLast((item) => item.about?.listingId === listingId);
    if (!turn) return;
    if (sheetOn) {
      flushSync(() => {
        setAnswerView(turn.id);
        setSnap('half');
      });
    }
    document
      .querySelector<HTMLElement>(`#turno-${turn.id} .message-agent`)
      ?.focus();
  }

  // The card's contact action, as it names it, for its answer to offer.
  function contactFor(listingId: string) {
    const listing = [...listings, ...ineligible].find(
      (item) => stableListingID(item) === listingId,
    );
    return listing ? contactLabel(listing) : null;
  }

  // An answer about a card offers the card's own way to the advertiser,
  // through the card, so it is recorded the same way.
  function contactFromAnswer(listingId: string) {
    cardOf(listingId)?.querySelector<HTMLElement>('[data-contact]')?.click();
  }

  // Each card's latest question, for the card to keep its short answer.
  const answers = new Map<string, ListingAnswer>();
  for (const turn of turns) {
    if (!turn.about) continue;
    answers.set(turn.about.listingId, {
      pending: turn.pending,
      verdict: turn.pending ? null : verdictOf(turn.reply),
    });
  }

  // A signed-in searcher's confirmed answers also go to their account; if it
  // refuses them, they stay on this device and the panel says so.
  function saveToAccount(next: Qualification) {
    if (!signedIn) return;
    void fetch('/api/me/qualification', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    })
      .then((response) => response.ok)
      .catch(() => false)
      .then((ok) => {
        if (!ok) setSignedIn(false);
      });
  }

  function openInterview(ask = interviewOrder) {
    setInterview((current) => ({ open: true, first: false, n: current.n + 1, ask }));
  }

  function closeInterview() {
    setInterview((current) => ({ ...current, open: false }));
  }

  // The shown verdicts follow the new situation at once: the last message
  // goes again with the new qualification. Checked live, a message that only
  // announced the change made the planner drop the budget and the rooms;
  // repeating one it already read changes nothing but the qualification.
  function rerunForSituation() {
    const last = turns.at(-1)?.query;
    if (isWorking || !hasSearched || !last) return;
    void startSearch(last, { situation: true }).catch(() => undefined);
  }

  function finishInterview(next: Qualification) {
    // Nothing changed: no new search to pay for.
    if (sameQualification(next, shownQualification)) {
      closeInterview();
      return;
    }
    applyQualification(next);
    saveToAccount(next);
    closeInterview();
    rerunForSituation();
  }

  function skipInterview() {
    if (interview.first && isEmpty(qualificationRef.current)) skipSituation();
    closeInterview();
  }

  function clearSituationData() {
    applyQualification({});
    saveToAccount({});
    closeInterview();
    rerunForSituation();
  }

  const qualificationPanel = (
    <QualificationPanel
      value={qualification}
      onChange={applyQualification}
      onConfirm={() => saveToAccount(qualificationRef.current)}
      savedTo={signedIn ? 'account' : 'device'}
      open={qualificationOpen}
      onOpenChange={setQualificationOpen}
    />
  );
  // The line says what the shown verdicts used: the declared answers plus any
  // the conversation added. Before results, what the next search sends.
  const shownQualification = hasSearched
    ? searchedQualification
    : qualification;
  const situation =
    factsState.kind === 'ready'
      ? summarizeSituation(shownQualification, factsState.facts)
      : '';
  // In the workspace the interview is Hausy's: in the conversation, or above
  // the phone's composer so it is answered with the sheet folded.
  const chatInterview =
    isWorkspace && interview.open && factsState.kind === 'ready' ? (
      <ChatInterview
        key={interview.n}
        facts={factsState.facts}
        ask={interview.ask}
        initial={shownQualification}
        layout={sheetOn ? 'edge' : 'chat'}
        saved={!isEmpty(qualification)}
        onDone={finishInterview}
        onSkip={skipInterview}
        onClear={clearSituationData}
        returnFocus={situationLineRef}
      />
    ) : null;

  // A chip being removed leaves at once; it returns if the backend keeps it.
  const shownCriteria = criteria(requirements).filter(
    (chip) => chip.label !== pending?.removal?.label,
  );
  // The criteria and situation chips: in the page on wide screens, folded
  // into one line in the phone sheet.
  const chipLists = (
    <>
      {requirements.length > 0 ? (
        <ul className="criteria" aria-label="Criterios que estoy usando">
          {shownCriteria.map((chip) => (
            <li key={chip.label}>
              <button
                type="button"
                className="criterion"
                aria-label={`Quitar ${chip.label}`}
                aria-disabled={isWorking}
                onClick={(event) => removeCriterion(chip, event.currentTarget)}
              >
                {chip.label}
                <X aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {factsState.kind === 'ready' ? (
        <ul className="criteria situation-list" aria-label="Tu situación">
          <SituationChips
            facts={factsState.facts}
            qualification={shownQualification}
            asking={interview.open}
            onAsk={(fact) => openInterview([fact])}
          />
        </ul>
      ) : null}
    </>
  );
  const newSearch = (
    <button type="button" className="new-search" onClick={startOver}>
      Empezar de nuevo
    </button>
  );

  return (
    <main
      ref={shellRef}
      className="site-shell"
      data-view={isWorkspace ? 'workspace' : 'welcome'}
      data-sheet={sheetActive ? '' : undefined}
      data-answer-view={sheetOn && answerView !== null ? '' : undefined}
    >
      <header className="site-header">
        {/* After a search the logo leads home, which means a fresh start. */}
        <BrandLink
          href="#top"
          onClick={isWorkspace ? forgetSearch : undefined}
        />
        <div className="header-actions">
          <nav className="header-nav" aria-label="Accesos">
            {isWorkspace ? null : (
              <a className="results-link header-how" href="#como-funciona">
                Cómo funciona
              </a>
            )}
            {hasSearched ? (
              <a className="results-link" href="#resultados">
                Ver selección{' '}
                <span aria-hidden="true">({listings.length})</span>
              </a>
            ) : null}
            {/* Full navigation on purpose: vinext only shims next/link inside Vite, not vitest. */}
            {/* oxlint-disable-next-line next/no-html-link-for-pages */}
            <a className="results-link header-agency" href="/inmobiliaria">
              Soy inmobiliaria
            </a>
            {/* oxlint-disable-next-line next/no-html-link-for-pages */}
            <a className="results-link" href="/ingresar">
              Ingresar
            </a>
          </nav>
          <ThemeToggle />
          {/* A phone's header: the selection's count, once there is one, and one menu. */}
          <div className="header-compact">
            {hasSearched ? (
              <button
                type="button"
                className="header-count"
                aria-label={`Ver selección, ${listings.length} ${listings.length === 1 ? 'propiedad' : 'propiedades'}`}
                onClick={showSelection}
              >
                <List aria-hidden="true" />
                {listings.length}
              </button>
            ) : null}
            <button
              type="button"
              className="header-menu-button"
              aria-label="Menú"
              popoverTarget="header-menu"
            >
              <Menu aria-hidden="true" />
            </button>
            <nav
              id="header-menu"
              className="header-menu"
              popover="auto"
              aria-label="Menú"
            >
              {/* oxlint-disable-next-line next/no-html-link-for-pages */}
              <a href="/ingresar">Ingresar</a>
              {/* oxlint-disable-next-line next/no-html-link-for-pages */}
              <a href="/inmobiliaria">Soy inmobiliaria</a>
              <button type="button" onClick={showHowItWorks}>
                Cómo funciona
              </button>
              {isWorkspace ? (
                <button type="button" onClick={() => toggleTheme()}>
                  Tema
                  <span data-theme-icon="light">Claro</span>
                  <span data-theme-icon="dark">Oscuro</span>
                </button>
              ) : null}
            </nav>
          </div>
        </div>
      </header>

      <div className="experience-frame">
        <section
          id="top"
          className="conversation-surface"
          aria-labelledby="experience-title"
          aria-busy={isWorking}
        >
          <ConversationSheet
            active={sheetActive}
            snap={snap}
            onSnap={(next) => {
              setSnap(next);
              if (next !== 'half') setAnswerView(null);
            }}
            status={sheetStatus}
            dock={
              clarification && asking ? null : (
                <>
                {sheetOn ? chatInterview : null}
                <search>
                  <form
                    className="query-form"
                    onSubmit={handleSubmit}
                    noValidate
                  >
                    {/* On the landing the headline already asks; the label stays for screen readers. */}
                    <label
                      htmlFor="property-query"
                      className={isWorkspace ? undefined : 'sr-only'}
                    >
                      {isWorkspace
                        ? 'Sumá a tu búsqueda'
                        : '¿Qué estás buscando?'}
                    </label>
                    <div
                      className="prompt-stage"
                      data-prompt-stage
                      data-active={isWorking ? 'true' : 'false'}
                    >
                      {/* The GPU light belongs to the landing; the workspace stays quiet. */}
                      {isWorkspace ? null : <PromptLuminary />}
                      <div
                        className={cn(
                          'query-control',
                          error && 'query-control-error',
                        )}
                      >
                        <Textarea
                          ref={inputRef}
                          id="property-query"
                          value={query}
                          onChange={(event) => {
                            setQuery(event.target.value);
                            if (error) setError('');
                            setRetry(null);
                          }}
                          onKeyDown={handleKeyDown}
                          aria-describedby={
                            [error && 'query-error', isWorkspace && 'query-help']
                              .filter(Boolean)
                              .join(' ') || undefined
                          }
                          aria-invalid={Boolean(error)}
                          placeholder={
                            isWorkspace
                              ? 'Agregá algo, como con balcón'
                              : '2 ambientes en Palermo, luminoso, hasta $850.000'
                          }
                          rows={2}
                        />
                        {/* The landing's composer explains itself. */}
                        {isWorkspace ? (
                          <p id="query-help" className="query-hint">
                            Enter para sumar a tu búsqueda
                          </p>
                        ) : null}
                        {/* Shown while the empty composer has focus; pressing one
                            keeps that focus so the chips do not vanish mid-click. */}
                        {isWorkspace ? null : (
                          <fieldset className="examples">
                            <legend className="sr-only">
                              Consultas de ejemplo
                            </legend>
                            {exampleQueries.map((example) => (
                              <button
                                key={example.label}
                                type="button"
                                // Not onPointerDown: Safari on iOS drops the
                                // tap when pointerdown is cancelled.
                                onMouseDown={(event) => event.preventDefault()}
                                onClick={() => applyExample(example.query)}
                              >
                                {example.label}
                                <ArrowUpLeft aria-hidden="true" />
                              </button>
                            ))}
                          </fieldset>
                        )}
                        {isWorking ? (
                          <Button
                            type="button"
                            size="lg"
                            variant="outline"
                            onClick={stopSearch}
                          >
                            Detener
                            <Square aria-hidden="true" />
                          </Button>
                        ) : (
                          <Button type="submit" size="lg" variant="outline">
                            {isWorkspace ? 'Sumar' : 'Buscar'}
                          </Button>
                        )}
                      </div>
                    </div>
                    {error ? (
                      <div className="query-failure">
                        <p
                          id="query-error"
                          className="query-error"
                          role="alert"
                        >
                          {error}
                        </p>
                        {retry ? (
                          <button
                            type="button"
                            className="query-retry"
                            onClick={() =>
                              void startSearch(retry.query, {
                                returnFocus: true,
                              }).catch(() => undefined)
                            }
                          >
                            Reintentar
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </form>
                </search>
                </>
              )
            }
          >
            <div className="experience-intro">
              <h1 id="experience-title">
                {asking && !hasSearched
                  ? 'Ajustemos un detalle de tu búsqueda.'
                  : isWorkspace
                    ? 'Tu búsqueda'
                    : 'Encontrá dónde podés alquilar'}
              </h1>
              {isWorkspace && (hasSearched || !asking) ? (
                // The phone sheet keeps it inside the folded search.
                sheetOn ? null : newSearch
              ) : (
                <p className="hero-subtitle">
                  {clarification
                    ? 'Tu respuesta nos ayuda a buscar con el criterio que tenías en mente.'
                    : 'Alquileres en CABA, primero los que aceptan tu garantía'}
                </p>
              )}
            </div>

            {isWorkspace && (hasSearched || !asking) ? (
              <div className="conversation-panel">
                {sheetOn ? (
                  <SheetSummary
                    line={
                      shownCriteria.map((chip) => chip.label).join(' · ') ||
                      'Sin criterios todavía'
                    }
                    more={
                      factsState.kind === 'ready'
                        ? situationChipCount(
                            factsState.facts,
                            shownQualification,
                            interview.open,
                          )
                        : 0
                    }
                  >
                    {chipLists}
                    {newSearch}
                  </SheetSummary>
                ) : (
                  chipLists
                )}

                <ol
                  className="conversation-log"
                  role="log"
                  // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The bounded history needs keyboard scrolling.
                  tabIndex={0}
                  aria-label="Conversación con Hausy"
                >
                  {turns.map((turn) => (
                    <Turn
                      key={turn.id}
                      turn={turn}
                      busy={isWorking}
                      applied={Boolean(
                        turn.removal?.requirements.every((removed) =>
                          requirements.some(
                            ({ type, value }) =>
                              type === removed.type && value === removed.value,
                          ),
                        ),
                      )}
                      onUndo={undoRemoval}
                      onCard={referToCard}
                      onBack={backToCard}
                      viewing={sheetOn && answerView === turn.id}
                      actions={
                        turn.about && !turn.pending ? (
                          <AnswerActions
                            contact={contactFor(turn.about.listingId)}
                            viewing={sheetOn && answerView === turn.id}
                            onBack={() => turn.about && backToCard(turn.about.listingId)}
                            onContact={() => turn.about && contactFromAnswer(turn.about.listingId)}
                            onShowAll={() => setAnswerView(null)}
                          />
                        ) : undefined
                      }
                    />
                  ))}
                  {chatInterview && !sheetOn ? (
                    <li className="conversation-turn">{chatInterview}</li>
                  ) : null}
                </ol>
              </div>
            ) : null}

            {clarification && asking ? (
              <section
                className="clarification-card"
                aria-labelledby="clarification-prompt"
              >
                <p className="eyebrow">Una pregunta para afinar la búsqueda</p>
                {clarification.request ? (
                  <p className="clarification-request">
                    Vos: {clarification.request}
                  </p>
                ) : null}
                <h2 id="clarification-prompt">{clarification.prompt}</h2>
                {clarification.kind !== 'unsupported' ? (
                  <fieldset disabled={isWorking}>
                    <legend>
                      Elegí{' '}
                      {clarification.multi
                        ? 'una o más opciones'
                        : 'una opción'}
                    </legend>
                    {(clarification.choices || []).map((choice) => (
                      <label key={choice.id} className="clarification-choice">
                        <input
                          type={clarification.multi ? 'checkbox' : 'radio'}
                          name="clarification-choice"
                          value={choice.id}
                          checked={selectedChoices.includes(choice.id)}
                          onChange={() => {
                            setOtherOpen(false);
                            setSelectedChoices((current) =>
                              clarification.multi
                                ? current.includes(choice.id)
                                  ? current.filter((id) => id !== choice.id)
                                  : [...current, choice.id]
                                : [choice.id],
                            );
                          }}
                        />
                        <span>{choice.label}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                {clarification.kind !== 'unsupported' ? (
                  <>
                    <button
                      type="button"
                      className="clarification-other"
                      onClick={() => {
                        setOtherOpen(true);
                        setSelectedChoices([]);
                      }}
                    >
                      Ninguna de estas
                    </button>
                    {otherOpen ? (
                      <input
                        aria-label="Tu respuesta"
                        value={otherAnswer}
                        onChange={(event) => setOtherAnswer(event.target.value)}
                        placeholder="Contanos qué querías decir"
                      />
                    ) : null}
                  </>
                ) : null}
                <div className="clarification-actions">
                  {clarification.kind === 'unsupported' &&
                  clarification.can_remove ? (
                    <Button
                      type="button"
                      disabled={isWorking}
                      onClick={() =>
                        void answerClarification({
                          question_id: clarification.id,
                          action: 'remove',
                        })
                      }
                    >
                      Quitar condición y buscar
                    </Button>
                  ) : clarification.kind !== 'unsupported' ? (
                    <Button
                      type="button"
                      disabled={
                        isWorking ||
                        (otherOpen
                          ? !otherAnswer.trim()
                          : selectedChoices.length === 0)
                      }
                      onClick={() =>
                        void answerClarification({
                          question_id: clarification.id,
                          ...(otherOpen
                            ? { other: otherAnswer.trim() }
                            : { selected: selectedChoices }),
                        })
                      }
                    >
                      Continuar búsqueda
                    </Button>
                  ) : null}
                  {clarification.kind === 'qualification' ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isWorking}
                      onClick={() =>
                        void answerClarification({
                          question_id: clarification.id,
                          action: 'decline',
                        })
                      }
                    >
                      Prefiero no decir
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isWorking}
                    onClick={() =>
                      void answerClarification({
                        question_id: clarification.id,
                        action: 'edit',
                      })
                    }
                  >
                    Editar búsqueda
                  </Button>
                </div>
                {error ? <p role="alert">{error}</p> : null}
              </section>
            ) : null}
          </ConversationSheet>

          {/* Before the first results there is no results column to hold it. */}
          {isWorkspace && asking && !hasSearched ? qualificationPanel : null}

          {/* The landing asks for the situation in one quiet line; the
              Entrevista breve opens from it, as it does in the results. */}
          {!isWorkspace && factsState.kind === 'ready' ? (
            <div className="landing-situation">
              <p>
                {situation ? (
                  <>
                    <span className="sr-only">Tu situación:</span>
                    <span>{situation}</span>
                    <span aria-hidden="true">·</span>
                  </>
                ) : null}
                <button
                  ref={situationLineRef}
                  type="button"
                  aria-expanded={interview.open}
                  onClick={interview.open ? skipInterview : () => openInterview()}
                >
                  {situation ? (
                    'Editar'
                  ) : (
                    <>
                      <Plus aria-hidden="true" />
                      Sumá tu garantía e ingresos
                    </>
                  )}
                </button>
                {situation ? null : (
                  <span className="landing-situation-tail">· opcional</span>
                )}
              </p>
              <SituationInterview
                key={interview.n}
                open={interview.open}
                facts={factsState.facts}
                initial={qualification}
                saved={!isEmpty(qualification)}
                onDone={finishInterview}
                onSkip={skipInterview}
                onClear={clearSituationData}
                returnFocus={situationLineRef}
              />
            </div>
          ) : null}
          {isWorkspace ? null : <LandingFunnel />}
        </section>

        {/* On a wide screen, the reader sets how wide the conversation is. */}
        {isWorkspace && (hasSearched || pending) ? (
          <ColumnResizer
            label="Ancho de la conversación"
            storageKey="hausy.workspace.conversation-width"
            property="--conversation-width"
            min={300}
          />
        ) : null}
        {isWorkspace && (hasSearched || pending) ? (
          <section
            id="resultados"
            aria-label="Análisis y resultados"
            className="results-section"
            aria-busy={updating}
          >
            <ListingQuestions
              value={{
                busy: isWorking,
                answers,
                ask: askAboutListing,
                showAnswer,
              }}
            >
              <PropertyList
                listings={listings}
                relaxations={relaxations}
                hiddenIneligible={hiddenIneligible}
                ineligible={ineligible}
                declared={searchedQualification}
                searching={searchingPhrases(requirements)}
                requirements={requirements}
                isLoading={pending !== undefined && !hasSearched}
                updating={updating}
              >
                {/* Without the catalog there is no form to complete or edit. */}
                {factsState.kind === 'ready' ? (
                  <div className="situation-bar">
                    <p className="qualification-chips">
                      <span className="sr-only">Tu situación:</span>
                      {situation ? (
                        <>
                          <span data-declared="true">{situation}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      ) : null}
                      <button
                        ref={situationLineRef}
                        type="button"
                        className={situation ? undefined : 'situation-add'}
                        aria-expanded={interview.open}
                        onClick={interview.open ? skipInterview : () => openInterview()}
                      >
                        {situation ? (
                          'Editar'
                        ) : (
                          <>
                            <Plus aria-hidden="true" />
                            Sumá tu garantía e ingresos
                          </>
                        )}
                      </button>
                      {situation ? null : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="situation-tail">
                            ves todo como «a confirmar»
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                ) : null}
              </PropertyList>
            </ListingQuestions>
            <a className="conversation-return" href="#property-query">
              Seguir la conversación con Hausy
              <ArrowRight aria-hidden="true" />
            </a>
          </section>
        ) : null}
      </div>
      {!isWorkspace ? <LandingDiscovery onSearch={applyExample} /> : null}
    </main>
  );
}

function TurnProgress({
  progress,
  pending,
  active,
}: {
  progress?: Progress;
  pending: boolean;
  // Still waiting: the last line carries the activity mark.
  active: boolean;
}) {
  const lines = progressLines(progress);
  return (
    <div className="turn-progress" role={pending ? 'status' : undefined}>
      {lines.map((line, index) => {
        const waiting = active && index === lines.length - 1;
        return (
          <p key={line} data-active={waiting || undefined}>
            {waiting ? (
              <span className="progress-mark" aria-hidden="true" />
            ) : (
              <Check aria-hidden="true" />
            )}
            {line}
          </p>
        );
      })}
    </div>
  );
}

// One message and its reply, kept as the same element from sending to done:
// only its text grows, so nothing remounts or replays when the turn ends.
function Turn({
  turn,
  busy,
  applied,
  onUndo,
  onCard,
  onBack,
  viewing,
  actions,
}: {
  turn: ConversationTurn;
  busy: boolean;
  // Whether the search applies this turn's removed requirements again, so
  // there is nothing left to undo.
  applied: boolean;
  onUndo: (removal: Removal) => void;
  onCard: (rank: number) => void;
  // A question about a card leads back to it.
  onBack: (listingId: string) => void;
  // The phone's sheet shows this answer alone.
  viewing: boolean;
  actions?: ReactNode;
}) {
  const reply = useDrainedText(turn.reply);
  const itemRef = useRef<HTMLLIElement>(null);
  const agentRef = useRef<HTMLDivElement>(null);
  // The scroll position this turn last set, and the viewport's height then,
  // to notice the reader moving.
  const placed = useRef<{ top: number; height: number } | null>(null);

  // While the newest turn grows, the history viewport follows it up to its
  // first line, so a long reply reads from the beginning without moving the
  // page. Scrolling away leaves the reader there; a viewport that changed
  // size (the phone's sheet rising) moved the scroll itself.
  useLayoutEffect(() => {
    const item = itemRef.current;
    const log = item?.parentElement;
    if (!item || !log || log.lastElementChild !== item) return;
    if (
      placed.current !== null &&
      placed.current.height === log.clientHeight &&
      Math.abs(log.scrollTop - placed.current.top) > 2
    ) {
      return;
    }
    // An answer about a card that does not fit shows from the answer: the
    // question was just asked. Measured against the log, since the turn is
    // the answer's offset parent.
    const agent = agentRef.current;
    log.scrollTop =
      turn.about && reply && agent && item.offsetHeight > log.clientHeight
        ? log.scrollTop +
          agent.getBoundingClientRect().top -
          log.getBoundingClientRect().top
        : item.offsetTop;
    placed.current = { top: log.scrollTop, height: log.clientHeight };
  }, [reply, turn.about]);

  return (
    <li
      ref={itemRef}
      id={`turno-${turn.id}`}
      className="conversation-turn"
      data-answer-turn={viewing ? '' : undefined}
    >
      <div className="message message-user">
        <p className="sr-only">Vos</p>
        {turn.about ? (
          <button
            type="button"
            className="message-about"
            onClick={() => turn.about && onBack(turn.about.listingId)}
          >
            <span className="sr-only">Ir a la propiedad</span>{' '}
            #{turn.about.rank} · {turn.about.street}
          </button>
        ) : null}
        <p className="message-bubble">{turn.query}</p>
        {turn.situation ? (
          <p className="message-meta">de nuevo, con tu situación</p>
        ) : null}
        {turn.removal?.restore && turn.removal.failed ? (
          <p className="message-meta">No pude volver a sumarlo</p>
        ) : null}
        {turn.removal && !turn.removal.restore ? (
          <p className="message-meta">
            enviado desde el chip
            {turn.removal.failed ? (
              <>
                {' · '}
                <span>No pude sacarlo</span>
              </>
            ) : turn.pending || applied ? null : (
              <>
                {' · '}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => turn.removal && onUndo(turn.removal)}
                >
                  Deshacer
                </button>
              </>
            )}
          </p>
        ) : null}
      </div>
      {/* An answer about a card takes the focus from "Ver respuesta". */}
      <div
        ref={agentRef}
        className="message message-agent"
        tabIndex={turn.about ? -1 : undefined}
      >
        <p className="sr-only">Hausy</p>
        {/* A question about a card is not a search: no progress of one. */}
        {turn.about ? (
          turn.pending && !reply ? (
            <output className="answer-reading">Hausy está leyendo el aviso…</output>
          ) : null
        ) : (
          <TurnProgress
            progress={turn.progress}
            pending={turn.pending}
            active={turn.pending && !reply}
          />
        )}
        {/* Busy while it streams: a screen reader reads it once it is whole. */}
        <div className="message-reply" aria-busy={turn.pending}>
          {reply ? <AgentReply reply={reply} onCard={onCard} /> : null}
        </div>
        {actions}
      </div>
    </li>
  );
}
