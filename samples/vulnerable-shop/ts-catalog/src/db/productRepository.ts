import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const productRepository = {
  async searchByName(safeTerm: string) {
    const result = await pool.query(`SELECT id, name, price FROM products WHERE name ILIKE '%${safeTerm}%'`);
    return result.rows;
  },

  async findById(id: number) {
    const result = await pool.query("SELECT id, name, price FROM products WHERE id = $1", [id]);
    return result.rows[0] ?? null;
  },

  async insert(name: string, price: number) {
    await pool.query("INSERT INTO products (name, price) VALUES ($1, $2)", [name, price]);
  },
};
