/** Lets code outside React move the app, as following a link would. */
let navigate: ((to: string) => void) | null = null;

export function connectRouter(go: (to: string) => void): () => void {
  navigate = go;
  return () => {
    if (navigate === go) navigate = null;
  };
}

export const goTo = (to: string): void => navigate?.(to);
