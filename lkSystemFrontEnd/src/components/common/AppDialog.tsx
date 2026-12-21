/**
 * The popup of the app. On a computer it opens in the middle of the screen; on
 * a phone or a tablet it slides up and takes almost the whole height (only what
 * it needs for `sm`), with the title and the buttons always visible.
 *
 *   <AppDialog open={open} onOpenChange={setOpen} size="lg" title="…" footer={<Button>…</Button>}>
 *     …
 *   </AppDialog>
 *
 * When the content decides on its own title and buttons (it loads first, for
 * example), leave `title` out and build it from the parts:
 *
 *   <AppDialog open={open} onOpenChange={setOpen}>
 *     <AppDialogHeader title="…" />
 *     <AppDialogBody>…</AppDialogBody>
 *     <AppDialogFooter>…</AppDialogFooter>
 *   </AppDialog>
 */
import { createContext, useContext, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

const SIZES = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  full: 'sm:max-w-6xl',
};

/** True inside the phone version: a title must belong to the drawer that shows it. */
const DrawerContext = createContext(false);

interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  size?: keyof typeof SIZES;
  /** Something is being saved: the popup cannot be closed by accident. */
  busy?: boolean;
  title?: ReactNode;
  description?: ReactNode;
  /** Status chips next to the title. */
  badges?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function AppDialog({
  open,
  onOpenChange,
  size = 'md',
  busy = false,
  title,
  description,
  badges,
  footer,
  children,
}: AppDialogProps) {
  const isMobile = useIsMobile();
  const change = (next: boolean) => {
    if (next || !busy) onOpenChange(next);
  };

  const content = title === undefined ? children : (
    <>
      <AppDialogHeader title={title} description={description} badges={badges} />
      <AppDialogBody>{children}</AppDialogBody>
      {footer && <AppDialogFooter>{footer}</AppDialogFooter>}
    </>
  );

  return (
    <DrawerContext.Provider value={isMobile}>
      {isMobile ? (
        <Drawer open={open} onOpenChange={change} dismissible={!busy}>
          <DrawerContent className={cn('max-h-[95dvh]! overflow-hidden rounded-t-2xl', size !== 'sm' && 'h-[95dvh]')}>
            {content}
          </DrawerContent>
        </Drawer>
      ) : (
        <Dialog open={open} onOpenChange={change}>
          <DialogContent className={cn('flex max-h-[90vh] flex-col gap-0 overflow-hidden rounded-xl p-0', SIZES[size])}>
            {content}
          </DialogContent>
        </Dialog>
      )}
    </DrawerContext.Provider>
  );
}

export function AppDialogHeader({ title, description, badges, children }: {
  title: ReactNode;
  description?: ReactNode;
  badges?: ReactNode;
  /** Anything else that stays visible above the content: tabs, a search box. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const inDrawer = useContext(DrawerContext);
  const Title = inDrawer ? DrawerTitle : DialogTitle;
  const Description = inDrawer ? DrawerDescription : DialogDescription;

  return (
    <div className={cn('shrink-0 border-b px-4 py-3 sm:px-6 sm:py-4', inDrawer && 'pt-2')}>
      <div className="flex items-start justify-between gap-3">
        {/* The desktop popup draws its own cross in this corner. */}
        <div className={cn('min-w-0 flex-1', !inDrawer && 'pr-8')}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Title className="text-base leading-snug font-semibold tracking-tight break-words sm:text-lg">{title}</Title>
            {badges}
          </div>
          {description
            ? (
              <Description asChild>
                <div className="mt-1 text-sm text-muted-foreground">{description}</div>
              </Description>
            )
            // Screen readers announce a popup by its description: never leave it out.
            : <Description className="sr-only">{title}</Description>}
        </div>
        {inDrawer && (
          <DrawerClose asChild>
            <Button variant="ghost" size="icon" icon={X} className="-mr-2 shrink-0" aria-label={t('actions.close')} />
          </DrawerClose>
        )}
      </div>
      {children}
    </div>
  );
}

/** The part that scrolls. A finger moving in it scrolls; it never closes the popup. */
export function AppDialogBody({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      data-vaul-no-drag
      className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5', className)}
    >
      {children}
    </div>
  );
}

/** The buttons: side by side and as wide as the screen allows on a phone, on the right on a computer. */
export function AppDialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6',
        'max-sm:*:data-[slot=button]:h-10 max-sm:*:data-[slot=button]:flex-1',
        className,
      )}
    >
      {children}
    </div>
  );
}
