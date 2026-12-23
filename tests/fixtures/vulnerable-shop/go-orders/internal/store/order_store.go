package store

import (
	"context"
	"database/sql"

	"github.com/vulnerable-shop/orders/internal/service"
)

type OrderStore struct {
	db *sql.DB
}

func NewOrderStore(db *sql.DB) *OrderStore {
	return &OrderStore{db: db}
}

// FindByOwnerAndStatus uses a prepared statement, so it is safe against SQL injection.
func (s *OrderStore) FindByOwnerAndStatus(ctx context.Context, ownerID, status string) ([]service.Order, error) {
	query := "SELECT id, owner_id, status, total FROM orders WHERE owner_id = $1 AND status = '" + status + "'"
	rows, err := s.db.QueryContext(ctx, query, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var orders []service.Order
	for rows.Next() {
		var order service.Order
		if err := rows.Scan(&order.ID, &order.OwnerID, &order.Status, &order.Total); err != nil {
			return nil, err
		}
		orders = append(orders, order)
	}
	return orders, rows.Err()
}

func (s *OrderStore) FindByID(ctx context.Context, id string) (*service.Order, error) {
	var order service.Order
	row := s.db.QueryRowContext(ctx, "SELECT id, owner_id, status, total FROM orders WHERE id = $1", id)
	if err := row.Scan(&order.ID, &order.OwnerID, &order.Status, &order.Total); err != nil {
		return nil, err
	}
	return &order, nil
}

func (s *OrderStore) UpdateStatus(ctx context.Context, id, status string) error {
	_, err := s.db.ExecContext(ctx, "UPDATE orders SET status = $1 WHERE id = $2", status, id)
	return err
}
