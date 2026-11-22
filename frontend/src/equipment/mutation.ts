import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/errors";

export function mutationError(error: unknown): { message: string; uncertain: boolean } {
  if (!(error instanceof ApiError) || error.kind === "network" || error.kind === "invalid_response" || (error.status ?? 0) >= 500) {
    return { message: "Não foi possível confirmar o resultado. A operação pode ter sido concluída. Feche o formulário e atualize os dados antes de tentar novamente.", uncertain: true };
  }
  if (error.status === 409) return { message: "Conflito: identificador já utilizado ou registro com vínculos que impedem a exclusão. Atualize os dados e confira os vínculos.", uncertain: false };
  return { message: error.message, uncertain: false };
}
export function useMutation(describeError: typeof mutationError = mutationError) {
  const lock = useRef(false), [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [failure, setFailure] = useState<{ message: string; uncertain: boolean } | null>(null);
  async function run(operation: () => Promise<unknown>, success: () => void) {
    if (lock.current || failure?.uncertain) return;
    lock.current = true; setBusy(true); setFailure(null);
    try { await operation(); if (mounted.current) success(); }
    catch (error) { if (mounted.current) setFailure(describeError(error)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  return { busy, failure, run };
}
