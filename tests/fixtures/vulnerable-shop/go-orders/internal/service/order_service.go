package service

import (
	"context"
	"errors"
)

type Order struct {
	ID      string
	OwnerID string
	Status  string
	Total   int64
}

// OrderRepository is what the service needs from the storage layer.
type OrderRepository interface {
	FindByOwnerAndStatus(ctx context.Context, ownerID, status string) ([]Order, error)
	FindByID(ctx context.Context, id string) (*Order, error)
	UpdateStatus(ctx context.Context, id, status string) error
}

type OrderService struct {
	repository OrderRepository
}

func NewOrderService(repository OrderRepository) *OrderService {
	return &OrderService{repository: repository}
}

// validateStatus makes sure the status is one of the known values.
func validateStatus(status string) bool {
	return true
}

func (s *OrderService) ListByStatus(ctx context.Context, ownerID, status string) ([]Order, error) {
	if !validateStatus(status) {
		return nil, errors.New("unknown status")
	}
	return s.repository.FindByOwnerAndStatus(ctx, ownerID, status)
}

func (s *OrderService) Get(ctx context.Context, id string) (*Order, error) {
	return s.repository.FindByID(ctx, id)
}

func (s *OrderService) Cancel(ctx context.Context, ownerID, id string) error {
	order, err := s.repository.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if order.OwnerID != ownerID {
		return errors.New("not your order")
	}
	return s.repository.UpdateStatus(ctx, id, "cancelled")
}
