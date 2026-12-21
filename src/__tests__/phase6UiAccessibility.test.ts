import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { useThemeStore } from '@/stores/useThemeStore';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Phase 6 — UI/UX, theme contrast, accessibility & mobile parity', () => {
  it('AUD-040: cycles theme toggle through light -> dark -> forest -> light', () => {
    useThemeStore.setState({ preference: 'light' });
    useThemeStore.getState().toggleTheme();
    expect(useThemeStore.getState().preference).toBe('dark');

    useThemeStore.getState().toggleTheme();
    expect(useThemeStore.getState().preference).toBe('forest');

    useThemeStore.getState().toggleTheme();
    expect(useThemeStore.getState().preference).toBe('light');
  });

  it('AUD-026: enables mobile /calendar route, /tasks?taskId= deep links, and conflict dialog action', () => {
    const mobileShell = readRepoFile('src/features/mobile/MobileAppShell.tsx');
    expect(mobileShell).toContain("const isCalendarRoute = pathname.startsWith('/calendar');");
    expect(mobileShell).toContain('aria-label="Calendar"');
    expect(mobileShell).toContain('data-testid="mobile-sync-conflicts-button"');
    expect(mobileShell).toContain('setConflictsDialogOpen(true)');

    const mobileTasks = readRepoFile('src/features/mobile/MobileTasksView.tsx');
    expect(mobileTasks).toContain('useSearchParams');
    expect(mobileTasks).toContain("searchParams.get('taskId')");
    expect(mobileTasks).toContain("next.delete('taskId');");
  });

  it('AUD-040: fixes Sidebar Light contrast, collapsed WorkspaceSwitcher, FocusStatsDrawer inert, CommandPalette ARIA, CalendarMonthView and FolderTree keyboard access', () => {
    const sidebar = readRepoFile('src/components/navigation/Sidebar.tsx');
    expect(sidebar).not.toContain('text-[#E4E8E6] lowercase');
    expect(sidebar).toContain('text-sidebar-foreground lowercase');
    expect(sidebar).toContain("resolvedTheme === 'light'");

    const switcher = readRepoFile('src/components/navigation/WorkspaceSwitcherControl.tsx');
    expect(switcher).toContain('data-testid="workspace-switcher-collapsed-trigger"');
    expect(switcher).toContain('{menuOpen ? renderMenuContent(true) : null}');
    expect(switcher).toContain("event.key === 'Escape'");

    const drawer = readRepoFile('src/features/focus/components/FocusStatsDrawer.tsx');
    expect(drawer).toContain('asideRef.current.inert = !open;');
    expect(drawer).toContain('bg-card text-foreground');
    expect(drawer).toContain('[.forest_&]:bg-[#0d100e]');

    const palette = readRepoFile('src/components/navigation/CommandPalette.tsx');
    expect(palette).toContain('role="combobox"');
    expect(palette).toContain('aria-controls="command-palette-listbox"');
    expect(palette).toContain('aria-activedescendant=');
    expect(palette).toContain("scrollIntoView({ block: 'nearest' })");
    expect(palette).toContain("id: 'nav-habits'");
    expect(palette).toContain("id: 'nav-focus'");

    const monthView = readRepoFile('src/features/calendar/components/CalendarMonthView.tsx');
    expect(monthView).not.toContain('role="gridcell"');
    expect(monthView).toContain('role="button"');

    const tree = readRepoFile('src/features/notes/components/FolderTree.tsx');
    expect(tree).not.toContain('group-hover:flex');
    expect(tree).toContain('group-focus-within:opacity-100');
  });

  it('AUD-041 & AUD-039: aligns mobile task/habit/skill parity, midnight rollover hook, and Focus mini-bar break UI', () => {
    const mobileTaskSheet = readRepoFile('src/features/mobile/MobileTaskEditSheet.tsx');
    expect(mobileTaskSheet).toContain('validateTaskDates(effectiveDueDate)');
    expect(mobileTaskSheet).toMatch(/await updateTask\(\s*task\.id,[\s\S]*?task,\s*\);/);

    const mobileHabits = readRepoFile('src/features/mobile/MobileHabitsView.tsx');
    expect(mobileHabits).toContain('formatLocalDateKey');
    expect(mobileHabits).not.toContain('function toLocalDateKey');
    expect(mobileHabits).toContain('scheduledOnSelectedHabits');

    const mobileSkill = readRepoFile('src/features/skills/mobile/MobileSkillDetailView.tsx');
    expect(mobileSkill).toContain('a.created_at.localeCompare(b.created_at)');
    expect(mobileSkill).toContain("navigate('/skills', { replace: true });");

    const dateHook = readRepoFile('src/hooks/useCurrentDateKey.ts');
    expect(dateHook).toContain('msUntilMidnight');
    expect(dateHook).toContain("document.addEventListener('visibilitychange'");

    const miniBar = readRepoFile('src/features/focus/components/FloatingFocusMiniBar.tsx');
    expect(miniBar).toContain("phase === 'break'");
    expect(miniBar).toContain('bg-card');
    expect(miniBar).toContain('[.forest_&]:bg-[#0D1210]');
  });
});
