import type { NextFunction, Request, Response } from "express";

/** Erreur métier portant le code HTTP à renvoyer. */
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

function statusOf(err: unknown): number {
  if (err instanceof HttpError) return err.status;
  // Erreurs levées par express.json() (JSON invalide, corps trop gros...)
  if (typeof err === "object" && err !== null && "status" in err && typeof err.status === "number") {
    return err.status;
  }
  return 500;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const status = statusOf(err);
  if (status >= 500) console.error(err);
  const message = status >= 500 ? "Erreur interne du serveur" : err instanceof Error ? err.message : "Requête invalide";
  res.status(status).json({ error: message });
}
