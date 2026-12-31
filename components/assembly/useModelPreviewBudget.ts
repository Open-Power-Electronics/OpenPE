'use client';

import { useMemo, useSyncExternalStore } from 'react';
import {
  defaultModelPreviewBudget,
  isModelPreviewBudgetValue,
  modelPreviewBudgetRanges,
  type ModelPreviewBudget,
  type ModelPreviewBudgetField,
} from './model-preview-limits';

const storageKey = 'openpe.model-preview-budget';
const changeEvent = 'openpe:model-preview-budget';
const emptyStorage = () => null;
const budgetFields = Object.keys(modelPreviewBudgetRanges) as ModelPreviewBudgetField[];

function readStorage() {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function parseBudget(source: string | null): Readonly<ModelPreviewBudget> {
  if (source !== null) {
    try {
      const value: ModelPreviewBudget = JSON.parse(source);
      if (
        value &&
        typeof value === 'object' &&
        Object.keys(value).length === budgetFields.length &&
        budgetFields.every((field) => isModelPreviewBudgetValue(field, value[field]))
      )
        return value;
    } catch {
      return defaultModelPreviewBudget;
    }
  }
  return defaultModelPreviewBudget;
}

function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(changeEvent, listener);
    window.removeEventListener('storage', listener);
  };
}

export function useModelPreviewBudget() {
  const source = useSyncExternalStore(subscribe, readStorage, emptyStorage);
  return useMemo(() => parseBudget(source), [source]);
}

export function readModelPreviewBudget() {
  return parseBudget(readStorage());
}

export function setModelPreviewBudget(field: ModelPreviewBudgetField, value: number) {
  if (!isModelPreviewBudgetValue(field, value)) throw new Error('Unsupported budget value.');
  const current = readModelPreviewBudget();
  if (current[field] === value) return;
  window.localStorage.setItem(storageKey, JSON.stringify({ ...current, [field]: value }));
  window.dispatchEvent(new Event(changeEvent));
}
