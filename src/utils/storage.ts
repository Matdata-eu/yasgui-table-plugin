/**
 * LocalStorage Wrapper
 * Handles persistence of display configuration with fallbacks
 */

import { DisplayConfiguration } from '../types/config';

/**
 * Check if localStorage is available
 */
function isLocalStorageAvailable(): boolean {
  try {
    const test = '__localStorage_test__';
    localStorage.setItem(test, test);
    localStorage.removeItem(test);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Save display configuration to localStorage
 */
export function saveDisplayConfig(key: string, config: DisplayConfiguration): void {
  if (!isLocalStorageAvailable()) {
    console.warn('localStorage not available, configuration will not persist');
    return;
  }

  try {
    // "Raw" decimals are undefined, which JSON.stringify would drop: the
    // default of 2 decimals would then come back after a reload. Store null.
    const stored = { ...config, decimalPlaces: config.decimalPlaces ?? null };
    localStorage.setItem(key, JSON.stringify(stored));
  } catch (error) {
    console.error('Failed to save display configuration:', error);
  }
}

/**
 * Load display configuration from localStorage
 */
export function loadDisplayConfig(key: string): DisplayConfiguration | null {
  if (!isLocalStorageAvailable()) {
    return null;
  }

  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      const config = JSON.parse(stored) as DisplayConfiguration;
      // null means "Raw": keep the key, so it overrides the default, as undefined.
      if (config && (config as { decimalPlaces?: number | null }).decimalPlaces === null) {
        config.decimalPlaces = undefined;
      }
      return config;
    }
  } catch (error) {
    console.error('Failed to load display configuration:', error);
  }

  return null;
}

/**
 * Clear display configuration from localStorage
 */
export function clearDisplayConfig(key: string): void {
  if (!isLocalStorageAvailable()) {
    return;
  }

  try {
    localStorage.removeItem(key);
  } catch (error) {
    console.error('Failed to clear display configuration:', error);
  }
}
