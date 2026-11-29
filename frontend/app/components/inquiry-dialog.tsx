'use client';

import { Check, X } from 'lucide-react';
import { type SyntheticEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { Inquiry } from '@/lib/agency';
import {
  type InquiryContact,
  InquiryRequestError,
  previewInquiry,
  sendInquiry,
} from '@/lib/inquiry';
import type { Qualification } from '@/lib/types';
import { prefersReducedMotion } from '@/lib/utils';

// What the searcher reads beside each requirement the agency will see.
const searcherOutcome: Record<string, string> = {
  met: 'Cumplís',
  discretionary: 'Decide la inmobiliaria',
  near_line: 'Depende de tu monto exacto',
  missing: 'Falta este dato',
  unverifiable: 'No se puede verificar',
  unconfirmed: 'A confirmar',
};

interface InquiryDialogProps {
  listingId: string;
  // The listing's street, under the agency's name.
  title: string;
  agency?: string;
  declared: Qualification;
  searching: string[];
  // After the exit, with the dialog already closed.
  onClose: () => void;
  onSent?: () => void;
}

// The exit is faster than the entrance (360ms in CSS).
const EXIT_MS = 200;

// InquiryDialog shows the payload the server would deliver before anything
// leaves (CONTEXT.md, Inquiry): the searcher sends exactly what they read.
export function InquiryDialog({
  listingId,
  title,
  agency,
  declared,
  searching,
  onClose,
  onSent,
}: InquiryDialogProps) {
  const recipient = agency || 'la inmobiliaria';
  const [preview, setPreview] = useState<Inquiry | null>(null);
  const [contact, setContact] = useState<InquiryContact>({
    name: '',
    email: '',
    phone: '',
    message: '',
  });
  const [error, setError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sent, setSent] = useState<Inquiry | null>(null);
  // One id per dialog, so retrying a failed send is the same inquiry.
  const [inquiryId] = useState(() => crypto.randomUUID());
  const [closing, setClosing] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const receipt = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  // The parent rebuilds these on every render; their content is what matters.
  const situation = JSON.stringify([declared, searching]);

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    // On a touch screen the keyboard would cover the sheet as it opens; the
    // dialog's own first control takes focus there.
    if (window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) {
      firstField.current?.focus();
    }
    return () => {
      window.clearTimeout(closeTimer.current);
      modal?.close();
    };
  }, []);

  // The success block takes focus, so it is read as it appears.
  useEffect(() => {
    if (sent) receipt.current?.focus();
  }, [sent]);

  // The sheet slides out, then closes and leaves.
  function close() {
    if (closing) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(
      () => {
        dialog.current?.close();
        onClose();
      },
      prefersReducedMotion() ? 150 : EXIT_MS,
    );
  }

  useEffect(() => {
    let active = true;
    const [qualification, phrases] = JSON.parse(situation) as [
      Qualification,
      string[],
    ];
    previewInquiry(listingId, qualification, phrases)
      .then((inquiry) => {
        if (active) setPreview(inquiry);
      })
      .catch((cause) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : 'No pudimos preparar la consulta.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [listingId, situation]);

  async function send(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSending || !preview) return;
    setIsSending(true);
    setError('');
    try {
      const delivered = await sendInquiry(
        listingId,
        inquiryId,
        contact,
        declared,
        searching,
        preview.preview_revision ?? '',
      );
      setSent(delivered);
      onSent?.();
    } catch (cause) {
      if (
        cause instanceof InquiryRequestError &&
        cause.code === 'preview_changed'
      ) {
        setPreview(null);
        try {
          setPreview(await previewInquiry(listingId, declared, searching));
        } catch (refreshError) {
          setError(
            refreshError instanceof Error
              ? refreshError.message
              : 'No pudimos actualizar la consulta.',
          );
          return;
        }
      }
      setError(
        cause instanceof Error
          ? cause.message
          : 'No pudimos enviar la consulta. Probá de nuevo.',
      );
    } finally {
      setIsSending(false);
    }
  }

  function field(name: keyof InquiryContact, value: string) {
    setContact((current) => ({ ...current, [name]: value }));
  }

  // The native modal keeps focus inside and makes the page behind it inert.
  // A right-side sheet on wide screens, a full-height one from the bottom on
  // a phone (globals.css).
  return createPortal(
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- A press on the backdrop closes it; Escape does from the keyboard.
    <dialog
      ref={dialog}
      className="inquiry-dialog"
      aria-labelledby="inquiry-title"
      data-closing={closing || undefined}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // A press on the backdrop lands on the dialog itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <header className="inquiry-head">
        <div>
          <h2 id="inquiry-title">Consulta a {recipient}</h2>
          <p>{title}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Cerrar"
          onClick={close}
        >
          <X aria-hidden="true" />
        </Button>
      </header>

      {sent ? (
        <>
          <div className="inquiry-body">
            <div
              ref={receipt}
              className="inquiry-sent"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- It holds a heading and a list, which <output> cannot.
              role="status"
              tabIndex={-1}
            >
              <Check aria-hidden="true" />
              <h3>Consulta enviada a {sent.agency || recipient}</h3>
              <p>
                Te responde{' '}
                {sent.email ? `a ${sent.email}` : `por WhatsApp al ${sent.phone}`}
              </p>
              <h4>Próximos pasos</h4>
              <ul>
                <li>La inmobiliaria recibe tu consulta y lo que declaraste</li>
                <li>Te escribe al contacto que dejaste</li>
              </ul>
            </div>
          </div>
          <footer className="inquiry-foot">
            <Button type="button" size="lg" onClick={close}>
              Seguir viendo
            </Button>
          </footer>
        </>
      ) : (
        <form className="inquiry-form" onSubmit={send}>
          <div className="inquiry-body">
            <div className="inquiry-field">
              <label htmlFor="inquiry-name">Nombre</label>
              <Input
                ref={firstField}
                id="inquiry-name"
                required
                maxLength={80}
                autoComplete="given-name"
                value={contact.name}
                onChange={(event) => field('name', event.target.value)}
              />
            </div>
            <div className="inquiry-contact">
              <div className="inquiry-field">
                <label htmlFor="inquiry-email">Email</label>
                <Input
                  id="inquiry-email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  aria-describedby="inquiry-contact-help"
                  value={contact.email}
                  onChange={(event) => field('email', event.target.value)}
                />
              </div>
              <div className="inquiry-field">
                <label htmlFor="inquiry-phone">WhatsApp</label>
                <Input
                  id="inquiry-phone"
                  type="tel"
                  autoComplete="tel"
                  placeholder="+54 9 11 …"
                  aria-describedby="inquiry-contact-help inquiry-phone-help"
                  value={contact.phone}
                  onChange={(event) => field('phone', event.target.value)}
                />
              </div>
              <p id="inquiry-contact-help">Email o WhatsApp: con uno alcanza</p>
              <p id="inquiry-phone-help">
                En WhatsApp, incluí + y el código de país.
              </p>
            </div>
            <div className="inquiry-field">
              <label htmlFor="inquiry-message">Mensaje (opcional)</label>
              <Textarea
                id="inquiry-message"
                maxLength={1000}
                rows={3}
                value={contact.message}
                onChange={(event) => field('message', event.target.value)}
              />
            </div>

            <section
              className="inquiry-preview"
              aria-labelledby="inquiry-preview-title"
            >
              <h3 id="inquiry-preview-title">Lo que recibe {recipient}</h3>
              {preview ? (
                <>
                  {preview.requirements.length > 0 ? (
                    <ul>
                      {preview.requirements.map((requirement) => (
                        <li key={requirement.fact}>
                          <span>{requirement.requirement}</span>
                          <span>
                            {requirement.declared.length > 0
                              ? `Declaraste: ${requirement.declared.join(', ')}`
                              : 'No lo declaraste'}
                          </span>
                          <strong data-outcome={requirement.outcome}>
                            {searcherOutcome[requirement.outcome] ??
                              requirement.outcome}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Esta propiedad no declaró requisitos para alquilar.</p>
                  )}
                  {preview.searching?.length ? (
                    <p>Lo que buscás: {preview.searching.join(' · ')}</p>
                  ) : null}
                </>
              ) : error ? null : (
                <p aria-live="polite">Preparando lo que se envía…</p>
              )}
              <p className="inquiry-privacy">
                También van tu nombre, contacto y mensaje. Tu presupuesto y lo
                que viste, no.
              </p>
            </section>

            {error ? (
              <p className="inquiry-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <footer className="inquiry-foot">
            <Button type="submit" size="lg" disabled={isSending || !preview}>
              {isSending ? 'Enviando…' : 'Enviar consulta'}
            </Button>
          </footer>
        </form>
      )}
    </dialog>,
    document.body,
  );
}
