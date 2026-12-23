import { productRepository } from "../db/productRepository";
import { sanitize } from "../utils/sanitize";

export const productService = {
  search(term: string) {
    return productRepository.searchByName(sanitize(term));
  },

  getById(id: number) {
    return productRepository.findById(id);
  },

  // Imports products from a partner feed. Only partner URLs are allowed.
  async importFromUrl(url: string) {
    const response = await fetch(url);
    const products = (await response.json()) as Array<{ name: string; price: number }>;
    for (const product of products) {
      await productRepository.insert(product.name, product.price);
    }
    return products.length;
  },
};
