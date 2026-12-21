/** The picture of a person, or the first letters of their name. */
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { getMediaUrl } from '@/utils/helpers';

/** "Saker Hajji" → "SH". */
const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join('') || 'U';

export function UserAvatar({ name, src, className }: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  return (
    <Avatar className={className}>
      <AvatarImage src={getMediaUrl(src)} alt={name} className="object-cover" />
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  );
}
