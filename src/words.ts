// The words the component shows; the application gives its own language, these are the ones it falls back to.
export type Words = {
  find: string; next: string; previous: string; matchCase: string; close: string; none: string;
  replace: string; replaceOne: string; replaceAll: string;
  /** {n} — characters of the line that are not drawn */
  cut: string;
  /** {n} — lines not shown */
  fold: string;
};

export const WORDS: Words = {
  find: 'Find', next: 'Next match', previous: 'Previous match', matchCase: 'Match case', close: 'Close', none: 'No matches',
  replace: 'Replace with', replaceOne: 'Replace', replaceAll: 'Replace all',
  cut: '… {n} more characters', fold: '{n} unchanged lines',
};
