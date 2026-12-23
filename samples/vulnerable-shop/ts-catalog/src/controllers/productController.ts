import type { Request, Response } from "express";
import { productService } from "@/services";

export const productController = {
  async search(req: Request, res: Response) {
    const products = await productService.search(String(req.query.q ?? ""));
    res.json(products);
  },

  async getById(req: Request, res: Response) {
    const product = await productService.getById(Number(req.params.id));
    if (!product) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(product);
  },

  async importFromUrl(req: Request, res: Response) {
    const imported = await productService.importFromUrl(req.body.url);
    res.json({ imported });
  },
};
