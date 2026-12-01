import { useCallback, useState } from 'react';

const ordinarySections = { properties: true, visualization: true, selection: true };
const compactSections = { properties: false, visualization: false, selection: false };
type Section = keyof typeof ordinarySections;

export default function useEditorSidebarSections(plugin: string | null) {
  const [state, setState] = useState({
    plugin,
    ordinary: ordinarySections,
    compact: compactSections,
  });
  if (state.plugin !== plugin) setState({ ...state, plugin, compact: compactSections });
  const sectionState =
    plugin && state.plugin !== plugin ? compactSections : state[plugin ? 'compact' : 'ordinary'];

  const setSection = useCallback((section: Section, open: boolean) => {
    setState((current) => {
      const target = current.plugin ? 'compact' : 'ordinary';
      if (current[target][section] === open) return current;
      return { ...current, [target]: { ...current[target], [section]: open } };
    });
  }, []);

  return [sectionState, setSection] as const;
}
