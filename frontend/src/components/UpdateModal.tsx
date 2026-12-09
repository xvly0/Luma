import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, ShieldAlert } from 'lucide-react';
import { formatBytes, type UpdateStatus } from '../utils/updater';
import { registerBackHandler } from '../utils/backGuard';
import { useLiquidModalSpring } from '../utils/useLiquidModalSpring';
import { LiquidButton, LiquidGlassSurface } from '../liquid-glass';
import { useMobileLiquidGlass } from './MobileLiquidGlassContext';

interface UpdateModalProps {
  open: boolean;
  status: UpdateStatus | null;
  onInstall: () => void;
  onRequestPermission: () => void;
  onDismiss: () => void;
}

interface NoteBlock {
  kind: 'heading' | 'bullet' | 'line' | 'gap';
  text: string;
}

function parseReleaseNotes(raw: string): NoteBlock[] {
  const cleaned = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!cleaned) return [];
  const blocks: NoteBlock[] = [];
  let prevGap = true;
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (!prevGap) {
        blocks.push({ kind: 'gap', text: '' });
        prevGap = true;
      }
      continue;
    }
    prevGap = false;
    const h = line.match(/^#{1,6}\s+(.+)$/);
    if (h) {
      blocks.push({ kind: 'heading', text: h[1].replace(/`/g, '') });
      continue;
    }
    const b = line.match(/^(?:[-*]|•)\s+(.+)$/);
    if (b) {
      blocks.push({ kind: 'bullet', text: b[1].replace(/`/g, '') });
      continue;
    }
    blocks.push({ kind: 'line', text: line.replace(/`/g, '') });
  }
  while (blocks.length > 0 && blocks[blocks.length - 1].kind === 'gap') {
    blocks.pop();
  }
  return blocks;
}

function renderInlineBold(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function UpdateModal({
  open,
  status,
  onInstall,
  onRequestPermission,
  onDismiss,
}: UpdateModalProps) {
  const lg = useMobileLiquidGlass();
  const isVisible = Boolean(open && status && status.version);
  const modalSpring = useLiquidModalSpring(isVisible, lg.enabled);
  const isBusy =
    status?.state === 'downloading' ||
    status?.state === 'installing' ||
    status?.state === 'restarting';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        e.preventDefault();
        onDismiss();
      }
    };
    const blockWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.updateModalNotes')) return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('wheel', blockWheel, { passive: false });
    const unregBack = registerBackHandler(() => {
      if (!isBusy) onDismiss();
    });
    return () => {
      unregBack();
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('wheel', blockWheel);
    };
  }, [open, isBusy, onDismiss]);

  const version = status?.version || '';
  const sizeLabel = formatBytes(status?.bytes || 0);
  const needsPerm = status?.state === 'failed' && status.reason === 'permission';
  const notes = parseReleaseNotes(status?.notes || '');
  const pct =
    typeof status?.progress === 'number' && status.progress >= 0
      ? Math.max(0, Math.min(100, Math.round(status.progress * 100)))
      : null;

  let progressText = 'Scaricamento…';
  if (status?.state === 'downloading') {
    progressText = pct !== null ? `Download · ${pct}%` : 'Scaricamento…';
  } else if (status?.state === 'installing') {
    progressText =
      status.platform === 'android'
        ? 'Conferma l’installazione…'
        : 'Applicazione aggiornamento…';
  } else if (status?.state === 'restarting') {
    progressText = 'Riavvio di Luma in corso…';
  }

  let subtitle = sizeLabel;
  if (status?.state === 'failed') {
    const errText = needsPerm
      ? 'Consenti l’installazione da questa app'
      : status.reason || 'Aggiornamento non riuscito';
    subtitle = sizeLabel ? `${sizeLabel} · ${errText}` : errText;
  }

  const inner = status && version ? (
    <>
      <div className={`updateModalIcon${needsPerm ? ' isWarn' : ''}`} aria-hidden="true">
        {needsPerm ? <ShieldAlert size={22} /> : <Download size={22} />}
      </div>

      <h2 className="updateModalTitle">v{version} disponibile</h2>

      {subtitle && (
        <p className={`updateModalSub${status.state === 'failed' ? ' isError' : ''}`}>
          {subtitle}
        </p>
      )}

      {notes.length > 0 && (
        <div className="updateModalNotes">
          {notes.map((block, i) => {
            if (block.kind === 'gap') return <div key={i} className="updateNoteGap" />;
            if (block.kind === 'heading') {
              return (
                <div key={i} className="updateNoteHeading">
                  {renderInlineBold(block.text)}
                </div>
              );
            }
            if (block.kind === 'bullet') {
              return (
                <div key={i} className="updateNoteLine">
                  <span className="updateNoteBullet">•</span>
                  <span>{renderInlineBold(block.text)}</span>
                </div>
              );
            }
            return (
              <div key={i} className="updateNoteLine">
                {renderInlineBold(block.text)}
              </div>
            );
          })}
        </div>
      )}

      {isBusy ? (
        <div className="updateProgressWrap">
          <div className="updateProgressTrack">
            <div
              className={`updateProgressFill${pct === null ? ' isIndeterminate' : ''}`}
              style={pct !== null ? { width: `${pct}%` } : undefined}
            />
          </div>
          <span className="updateProgressLabel">{progressText}</span>
        </div>
      ) : lg.enabled ? (
        <div className="updateModalActions isLiquidGlass">
          <LiquidButton
            variant="regular"
            theme="dark"
            shape="capsule"
            size="md"
            fullWidth
            onClick={onDismiss}
          >
            Più tardi
          </LiquidButton>
          <LiquidButton
            variant="tinted"
            tint={needsPerm ? lg.amberTint : lg.primaryTint}
            theme="dark"
            shape="capsule"
            size="md"
            fullWidth
            style={{ color: needsPerm ? '#ffffff' : lg.primaryTintText }}
            onClick={needsPerm ? onRequestPermission : onInstall}
          >
            {needsPerm ? 'Consenti' : 'Aggiorna'}
          </LiquidButton>
        </div>
      ) : (
        <div className="updateModalActions">
          <button
            type="button"
            className="updateModalBtn secondary tapScaleBtn"
            onClick={onDismiss}
          >
            Più tardi
          </button>
          <button
            type="button"
            className="updateModalBtn primary tapScaleBtn"
            onClick={needsPerm ? onRequestPermission : onInstall}
          >
            {needsPerm ? 'Consenti' : 'Aggiorna'}
          </button>
        </div>
      )}
    </>
  ) : null;

  if (lg.enabled) {
    if (!modalSpring.mounted || !inner) return null;
    return (
      <div
        className="partyModalOverlay isLiquidGlass"
        role="dialog"
        aria-modal="true"
        aria-label={`Aggiornamento v${version}`}
        style={{ pointerEvents: open ? 'auto' : 'none' }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !isBusy && open) onDismiss();
        }}
      >
        <div
          ref={modalSpring.scrimRef}
          className="lumaDialogScrim"
          onClick={() => {
            if (!isBusy && open) onDismiss();
          }}
          aria-hidden="true"
        />
        <div className="updateModalCard isLiquidGlass">
          <LiquidGlassSurface
            ref={modalSpring.surfaceRef}
            preset="dialog"
            variant="regular"
            theme="dark"
            shape="rounded-rect"
            cornerRadius={32}
            blur={8}
            refractionHeight={24}
            refractionAmount={48}
            depthEffect={1.0}
            surfaceColor="rgba(18, 18, 18, 0.40)"
            highlight={{ style: 'plain', width: 0.65, blurRadius: 0.25, alpha: 0.38 }}
            chromaticAberration={lg.chromatic ? 0.35 : 0}
            initialSize={{ width: 340, height: 320 }}
            className="lumaModalGlassSurface"
          >
            {inner}
          </LiquidGlassSurface>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && status && version && (
        <motion.div
          key="vela-update-modal"
          className="partyModalOverlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Aggiornamento v${version}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isBusy) onDismiss();
          }}
        >
          <motion.div
            className="updateModalCard"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
          >
            {inner}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
