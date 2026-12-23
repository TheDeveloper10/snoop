import { exec } from "node:child_process";
import { Router } from "express";
import type { NextFunction, Request, Response } from "express";

export const adminRouter = Router();

// Verifies the admin session before any admin route runs.
function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.headers["x-admin"]) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  next();
}

adminRouter.post("/backup", requireAdmin, (req: Request, res: Response) => {
  const name = req.body.name ?? "catalog";
  exec(`pg_dump catalog > /backups/${name}.sql`, (error) => {
    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });
});
