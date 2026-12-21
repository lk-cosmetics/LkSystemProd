/**
 * Justificatifs: photos and PDFs attached to a document or a payment.
 *
 * Big phone photos are shrunk in the browser before they are sent (faster on a
 * mobile connection); the server then re-encodes every image as a compressed
 * JPEG and keeps PDFs as they are.
 */
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { Camera, Download, FileImage, FileText, Loader2, Paperclip, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import {
  partnerApiError,
  partnerService,
  type AttachmentTarget,
  type PartnerAttachment,
} from '@/services/partner.service';
import { dateLabel, formatBytes } from './format';

export const ATTACHMENT_ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

/** A reason the file cannot be sent, or null when it can. */
export function rejectReason(file: File): string | null {
  const name = file.name;
  if (/\.hei[cf]$/i.test(name) || /heic|heif/i.test(file.type)) {
    return i18n.t('partners:attachments.heic', { name });
  }
  if (isPdf(file)) return file.size > MAX_PDF_BYTES ? i18n.t('partners:attachments.tooLarge', { name, size: 10 }) : null;
  if (!IMAGE_TYPES.includes(file.type)) return i18n.t('partners:attachments.wrongType', { name });
  return file.size > MAX_IMAGE_BYTES ? i18n.t('partners:attachments.tooLarge', { name, size: 15 }) : null;
}

/** Shrink a large photo to at most 2400 px on its long side, as JPEG. */
async function shrinkPhoto(file: File): Promise<File> {
  if (!IMAGE_TYPES.includes(file.type) || file.size < 1_500_000 || typeof createImageBitmap !== 'function') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

/** Upload files one by one; returns what the server stored. */
export async function uploadFiles(
  target: AttachmentTarget,
  files: File[],
  onProgress?: (index: number, percent: number) => void,
): Promise<{ saved: PartnerAttachment[]; failed: string[] }> {
  const saved: PartnerAttachment[] = [];
  const failed: string[] = [];
  for (const [index, file] of files.entries()) {
    try {
      const ready = await shrinkPhoto(file);
      saved.push(await partnerService.uploadAttachment(target, ready, percent => onProgress?.(index, percent)));
    } catch (error) {
      failed.push(partnerApiError(error, i18n.t('partners:attachments.uploadFailed', { name: file.name })));
    }
  }
  return { saved, failed };
}

function FileGlyph({ type, className }: { type: string; className?: string }) {
  const Icon = type === 'application/pdf' ? FileText : FileImage;
  return <Icon className={className} />;
}

/** Opens a justificatif inside the app: the image, or the PDF in a frame. */
function AttachmentViewer({ attachment, onClose }: { attachment: PartnerAttachment | null; onClose: () => void }) {
  const { t } = useTranslation(['partners', 'common']);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!attachment) return undefined;
    let objectUrl: string | null = null;
    let stale = false;
    setUrl(null);
    setFailed(false);
    partnerService.downloadAttachment(attachment.id)
      .then(blob => {
        if (stale) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment]);

  const isPdfFile = attachment?.content_type === 'application/pdf';

  return (
    <Dialog open={attachment !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="truncate text-base">{attachment?.original_name}</DialogTitle>
          <DialogDescription>
            {attachment && (attachment.uploaded_by_name
              ? t('attachments.metaBy', { size: formatBytes(attachment.size), date: dateLabel(attachment.created_at), name: attachment.uploaded_by_name })
              : t('attachments.meta', { size: formatBytes(attachment.size), date: dateLabel(attachment.created_at) }))}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-[50vh] flex-1 items-center justify-center overflow-hidden rounded-lg bg-muted/60">
          {failed && <p className="text-sm text-muted-foreground">{t('attachments.openFailed')}</p>}
          {!failed && !url && <Loader2 className="size-6 animate-spin text-muted-foreground" />}
          {url && (isPdfFile
            ? <iframe src={url} title={attachment?.original_name} className="h-[70vh] w-full rounded-lg bg-white" />
            : <img src={url} alt={attachment?.original_name} className="max-h-[70vh] w-auto max-w-full object-contain" />)}
        </div>
        {url && (
          <div className="flex justify-end">
            <Button asChild variant="outline" className="gap-2">
              <a href={url} download={attachment?.original_name}>
                <Download className="size-4" />
                {t('common:actions.download')}
              </a>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface AttachmentsProps {
  target: AttachmentTarget;
  attachments: PartnerAttachment[];
  canEdit: boolean;
  onChange: (next: PartnerAttachment[]) => void;
  /** Compact: a row of file chips and an "Attach" button (used on payments). */
  compact?: boolean;
}

export function Attachments({ target, attachments, canEdit, onChange, compact = false }: AttachmentsProps) {
  const { t } = useTranslation(['partners', 'common']);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<{ name: string; percent: number }[]>([]);
  const [viewing, setViewing] = useState<PartnerAttachment | null>(null);
  const [deleting, setDeleting] = useState<PartnerAttachment | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const room = MAX_ATTACHMENTS - attachments.length;
  const uploading = uploads.length > 0;

  const send = async (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    if (files.length === 0) return;
    const accepted: File[] = [];
    for (const file of files) {
      const reason = rejectReason(file);
      if (reason) toast.error(reason);
      else accepted.push(file);
    }
    if (accepted.length > room) {
      toast.error(room > 0
        ? t('attachments.tooManyRoom', { max: MAX_ATTACHMENTS, room })
        : t('attachments.tooManyFull', { max: MAX_ATTACHMENTS }));
      accepted.splice(Math.max(0, room));
    }
    if (accepted.length === 0) return;
    setUploads(accepted.map(file => ({ name: file.name, percent: 0 })));
    const { saved, failed } = await uploadFiles(target, accepted, (index, percent) =>
      setUploads(current => current.map((item, i) => (i === index ? { ...item, percent } : item))));
    setUploads([]);
    failed.forEach(message => toast.error(message));
    if (saved.length) {
      onChange([...attachments, ...saved]);
      toast.success(t('attachments.uploaded', { count: saved.length }));
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (canEdit && !uploading) void send(event.dataTransfer.files);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      await partnerService.deleteAttachment(deleting.id);
      onChange(attachments.filter(item => item.id !== deleting.id));
      toast.success(t('attachments.deleted'));
      setDeleting(null);
    } catch (error) {
      toast.error(partnerApiError(error, t('attachments.deleteFailed')));
    } finally {
      setBusyDelete(false);
    }
  };

  const picker = (
    <input
      ref={inputRef}
      type="file"
      accept={ATTACHMENT_ACCEPT}
      multiple
      className="sr-only"
      tabIndex={-1}
      onChange={event => {
        void send(event.target.files);
        event.target.value = '';
      }}
    />
  );

  const dialogs = (
    <>
      <AttachmentViewer attachment={viewing} onClose={() => setViewing(null)} />
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && !busyDelete && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('attachments.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('attachments.deleteBody', { name: deleting?.original_name ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyDelete}>{t('ui.keepIt')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={busyDelete}
              onClick={event => {
                event.preventDefault();
                void confirmDelete();
              }}
            >
              {t('common:actions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {attachments.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setViewing(item)}
            className="inline-flex h-7 max-w-48 items-center gap-1.5 rounded-md bg-muted px-2 text-xs text-foreground/80 transition-colors hover:bg-muted/70 hover:text-foreground"
            title={item.original_name}
          >
            <FileGlyph type={item.content_type} className="size-3.5 shrink-0" />
            <span className="truncate">{item.original_name}</span>
          </button>
        ))}
        {uploading && (
          <span className="inline-flex h-7 items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {t('attachments.uploading')}
          </span>
        )}
        {canEdit && !uploading && room > 0 && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
            onClick={() => inputRef.current?.click()}
          >
            <Paperclip className="size-3.5" />
            {attachments.length ? t('common:actions.add') : t('attachments.attach')}
          </Button>
        )}
        {picker}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-2">
      {attachments.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {attachments.map(item => (
            <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                <FileGlyph type={item.content_type} className="size-4" />
              </span>
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setViewing(item)}>
                <p className="truncate text-sm font-medium hover:underline hover:underline-offset-4">{item.original_name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {formatBytes(item.size)}
                  {item.original_size > item.size ? ` ${t('attachments.compressedFrom', { size: formatBytes(item.original_size) })}` : ''}
                  {' · '}
                  {dateLabel(item.created_at)}
                  {item.uploaded_by_name ? ` · ${item.uploaded_by_name}` : ''}
                </p>
              </button>
              {canEdit && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={t('attachments.deleteFile', { name: item.original_name })}
                  onClick={() => setDeleting(item)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {uploads.map(item => (
        <div key={item.name} className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
          <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm">{item.name}</p>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-sky-500 transition-[width] duration-200" style={{ width: `${item.percent}%` }} />
            </div>
          </div>
        </div>
      ))}

      {canEdit && room > 0 && !uploading && (
        <div
          onDragOver={event => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center gap-1 rounded-lg border border-dashed px-4 py-5 text-center transition-colors',
            dragging ? 'border-sky-500 bg-sky-500/5' : 'border-border',
          )}
        >
          <Button type="button" variant="outline" className="gap-2 sm:hidden" onClick={() => inputRef.current?.click()}>
            <Camera className="size-4" />
            {t('attachments.takePhoto')}
          </Button>
          <Upload className="mb-1 hidden size-5 text-muted-foreground sm:block" />
          <p className="hidden text-sm sm:block">
            <Trans
              t={t}
              i18nKey="attachments.drop"
              components={{
                pick: (
                  <button
                    type="button"
                    className="font-medium underline underline-offset-4 hover:text-foreground"
                    onClick={() => inputRef.current?.click()}
                  />
                ),
              }}
            />
          </p>
          <p className="text-xs text-muted-foreground">{t('attachments.dropHint')}</p>
        </div>
      )}
      {!canEdit && attachments.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('attachments.none')}</p>
      )}
      {picker}
      {dialogs}
    </div>
  );
}

/** Files chosen before the document exists; they are uploaded right after the first save. */
export function QueuedFiles({ files, onChange, label }: { files: File[]; onChange: (files: File[]) => void; label: string }) {
  const { t } = useTranslation(['partners', 'common']);
  const inputRef = useRef<HTMLInputElement>(null);

  const add = (list: FileList | null) => {
    const next = [...files];
    for (const file of Array.from(list ?? [])) {
      const reason = rejectReason(file);
      if (reason) toast.error(reason);
      else if (next.length < MAX_ATTACHMENTS) next.push(file);
    }
    onChange(next);
  };

  return (
    <div className="grid grid-cols-1 gap-2">
      {files.map((file, index) => (
        <div key={`${file.name}-${index}`} className="flex items-center gap-3 rounded-lg border px-3 py-2">
          <FileGlyph type={isPdf(file) ? 'application/pdf' : file.type} className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
          <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            aria-label={t('attachments.removeFile', { name: file.name })}
            onClick={() => onChange(files.filter((_, i) => i !== index))}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      {files.length < MAX_ATTACHMENTS && (
        <Button type="button" variant="outline" className="h-auto min-h-10 justify-start gap-2 whitespace-normal border-dashed py-2 text-left font-normal" onClick={() => inputRef.current?.click()}>
          <Paperclip className="size-4" />
          {label}
        </Button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ATTACHMENT_ACCEPT}
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={event => {
          add(event.target.files);
          event.target.value = '';
        }}
      />
    </div>
  );
}
