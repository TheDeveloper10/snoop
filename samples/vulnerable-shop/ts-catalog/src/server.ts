import express from "express";
import { adminRouter } from "./routes/admin";
import { productRouter } from "./routes/products";

const app = express();
app.use(express.json());
app.use("/products", productRouter);
app.use("/admin", adminRouter);

app.listen(3000, () => console.log("catalog service listening on :3000"));
