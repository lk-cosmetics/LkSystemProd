/** A button that opens the file chooser and hands over the chosen file. */
import { useRef, type ChangeEvent, type ComponentProps } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** A file chosen on this device, not sent yet. */
export interface PickedFile {
  file: File;
  /** Its content as a `data:` address, to show it before it is sent. */
  preview: string;
}

export function FileButton({ accept, onPick, ...button }: Omit<ComponentProps<typeof Button>, 'onClick'> & {
  accept: string;
  onPick: (picked: PickedFile) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Without this, choosing the same file again would do nothing.
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onPick({ file, preview: reader.result as string });
    reader.readAsDataURL(file);
  };

  return (
    <>
      <input ref={inputRef} type="file" accept={accept} onChange={pick} className="hidden" />
      <Button
        type="button"
        variant="outline"
        icon={Upload}
        {...button}
        onClick={() => inputRef.current?.click()}
      />
    </>
  );
}
