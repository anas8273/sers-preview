import { useCallback, useEffect, useMemo, useState } from "react";

export interface LocalSectionConfigEntry {
  id: number;
  sectionId: string;
  configType: string;
  name: string;
  description?: string;
  data?: Record<string, any>;
}

export interface CreateSectionConfigInput {
  sectionId: string;
  configType: string;
  name: string;
  description?: string;
  data?: Record<string, any>;
}

export interface UpdateSectionConfigInput {
  id: number;
  name?: string;
  description?: string;
  data?: Record<string, any>;
}

const STORAGE_KEY = "sers_admin_section_configs_v1";

function readAllConfigs(): LocalSectionConfigEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalSectionConfigEntry[]) : [];
  } catch {
    return [];
  }
}

function writeAllConfigs(entries: LocalSectionConfigEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota issues in restricted browser contexts.
  }
}

export function useLocalSectionConfigs(
  sectionId: string,
  callbacks?: {
    onCreate?: () => void;
    onUpdate?: () => void;
    onDelete?: () => void;
  },
) {
  const [entries, setEntries] = useState<LocalSectionConfigEntry[]>(() => readAllConfigs());

  const refetch = useCallback(() => {
    setEntries(readAllConfigs());
  }, []);

  useEffect(() => {
    setEntries(readAllConfigs());
  }, [sectionId]);

  const data = useMemo(
    () => (sectionId ? entries.filter(item => item.sectionId === sectionId) : []),
    [entries, sectionId],
  );

  const createMut = useMemo(
    () => ({
      isPending: false,
      mutate: (input: CreateSectionConfigInput) => {
        const current = readAllConfigs();
        const nextId = current.reduce((max, item) => Math.max(max, item.id), 0) + 1;
        const next: LocalSectionConfigEntry[] = [
          ...current,
          {
            id: nextId,
            sectionId: input.sectionId,
            configType: input.configType,
            name: input.name,
            description: input.description,
            data: input.data,
          },
        ];
        writeAllConfigs(next);
        setEntries(next);
        callbacks?.onCreate?.();
      },
    }),
    [callbacks],
  );

  const updateMut = useMemo(
    () => ({
      isPending: false,
      mutate: (input: UpdateSectionConfigInput) => {
        const current = readAllConfigs();
        const next = current.map(item =>
          item.id === input.id
            ? {
                ...item,
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.description !== undefined ? { description: input.description } : {}),
                ...(input.data !== undefined ? { data: input.data } : {}),
              }
            : item,
        );
        writeAllConfigs(next);
        setEntries(next);
        callbacks?.onUpdate?.();
      },
    }),
    [callbacks],
  );

  const deleteMut = useMemo(
    () => ({
      isPending: false,
      mutate: (input: { id: number }) => {
        const current = readAllConfigs();
        const next = current.filter(item => item.id !== input.id);
        writeAllConfigs(next);
        setEntries(next);
        callbacks?.onDelete?.();
      },
    }),
    [callbacks],
  );

  return { data, refetch, createMut, updateMut, deleteMut };
}
