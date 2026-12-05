import {
  Atom,
  BookOpen,
  Brain,
  Code2,
  Compass,
  Cpu,
  Globe,
  GraduationCap,
  Layers,
  Music,
  Sigma,
  Terminal,
  type LucideIcon,
} from 'lucide-react';

export interface SkillIconOption {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
}

export const SKILL_ICON_OPTIONS: readonly SkillIconOption[] = [
  { id: 'book-open', label: 'Syllabus', icon: BookOpen },
  { id: 'code-2', label: 'Code / DSA', icon: Code2 },
  { id: 'cpu', label: 'Systems', icon: Cpu },
  { id: 'sigma', label: 'Math', icon: Sigma },
  { id: 'graduation-cap', label: 'Course', icon: GraduationCap },
  { id: 'brain', label: 'ML / AI', icon: Brain },
  { id: 'atom', label: 'Physics', icon: Atom },
  { id: 'globe', label: 'Language', icon: Globe },
  { id: 'layers', label: 'Architecture', icon: Layers },
  { id: 'terminal', label: 'CLI / DevOps', icon: Terminal },
  { id: 'compass', label: 'Strategy', icon: Compass },
  { id: 'music', label: 'Audio', icon: Music },
];

export interface SkillColorMeta {
  readonly id: string;
  readonly label: string;
  readonly dotClass: string;
  readonly barClass: string;
  readonly badgeClass: string;
  readonly iconClass: string;
  readonly ringClass: string;
}

export const SKILL_COLOR_OPTIONS: readonly SkillColorMeta[] = [
  {
    id: 'sage',
    label: 'Sage',
    dotClass: 'bg-[#6E9E88]',
    barClass: 'bg-[#6E9E88]',
    badgeClass: 'border-[#6E9E88]/35 bg-[#6E9E88]/12 text-[#8AB8A3]',
    iconClass: 'border-[#6E9E88]/30 bg-[#6E9E88]/12 text-[#8AB8A3]',
    ringClass: 'ring-[#6E9E88]/40',
  },
  {
    id: 'terracotta',
    label: 'Terracotta',
    dotClass: 'bg-[#d97757]',
    barClass: 'bg-[#d97757]',
    badgeClass: 'border-[#d97757]/35 bg-[#d97757]/12 text-[#f0a287]',
    iconClass: 'border-[#d97757]/30 bg-[#d97757]/12 text-[#f0a287]',
    ringClass: 'ring-[#d97757]/40',
  },
  {
    id: 'blue',
    label: 'Slate Blue',
    dotClass: 'bg-[#6495B8]',
    barClass: 'bg-[#6495B8]',
    badgeClass: 'border-[#6495B8]/35 bg-[#6495B8]/12 text-[#8FBCE0]',
    iconClass: 'border-[#6495B8]/30 bg-[#6495B8]/12 text-[#8FBCE0]',
    ringClass: 'ring-[#6495B8]/40',
  },
  {
    id: 'amber',
    label: 'Amber',
    dotClass: 'bg-[#d8a24a]',
    barClass: 'bg-[#d8a24a]',
    badgeClass: 'border-[#d8a24a]/35 bg-[#d8a24a]/12 text-[#e8be74]',
    iconClass: 'border-[#d8a24a]/30 bg-[#d8a24a]/12 text-[#e8be74]',
    ringClass: 'ring-[#d8a24a]/40',
  },
  {
    id: 'violet',
    label: 'Violet',
    dotClass: 'bg-[#9480c9]',
    barClass: 'bg-[#9480c9]',
    badgeClass: 'border-[#9480c9]/35 bg-[#9480c9]/12 text-[#b7a7e6]',
    iconClass: 'border-[#9480c9]/30 bg-[#9480c9]/12 text-[#b7a7e6]',
    ringClass: 'ring-[#9480c9]/40',
  },
  {
    id: 'rose',
    label: 'Crimson',
    dotClass: 'bg-[#c96e76]',
    barClass: 'bg-[#c96e76]',
    badgeClass: 'border-[#c96e76]/35 bg-[#c96e76]/12 text-[#e49ca2]',
    iconClass: 'border-[#c96e76]/30 bg-[#c96e76]/12 text-[#e49ca2]',
    ringClass: 'ring-[#c96e76]/40',
  },
  {
    id: 'slate',
    label: 'Graphite',
    dotClass: 'bg-[#7E8B85]',
    barClass: 'bg-[#7E8B85]',
    badgeClass: 'border-border bg-muted/50 text-muted-foreground',
    iconClass: 'border-border bg-muted/40 text-muted-foreground',
    ringClass: 'ring-[#7E8B85]/40',
  },
];

export function getSkillIcon(iconId: string): LucideIcon {
  return (
    SKILL_ICON_OPTIONS.find((item) => item.id === iconId)?.icon ?? BookOpen
  );
}

export function getSkillColorMeta(colorId: string): SkillColorMeta {
  return (
    SKILL_COLOR_OPTIONS.find((item) => item.id === colorId) ??
    SKILL_COLOR_OPTIONS[0]!
  );
}

export function formatFocusHours(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0h';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}
