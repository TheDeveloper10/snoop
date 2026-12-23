import { Router } from "express";
import { productController } from "../controllers/productController";

export const productRouter = Router();

productRouter.get("/search", productController.search);
productRouter.get("/:id", productController.getById);
productRouter.post("/import", productController.importFromUrl);
