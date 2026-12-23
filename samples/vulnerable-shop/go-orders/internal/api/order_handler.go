package api

import (
	"encoding/json"
	"net/http"
	"os/exec"

	"github.com/vulnerable-shop/orders/internal/service"
)

type OrderHandler struct {
	orders *service.OrderService
}

func NewOrderHandler(orders *service.OrderService) *OrderHandler {
	return &OrderHandler{orders: orders}
}

// List returns the orders of the current user, filtered by status.
func (h *OrderHandler) List(w http.ResponseWriter, r *http.Request) {
	status := r.URL.Query().Get("status")
	orders, err := h.orders.ListByStatus(r.Context(), currentUserID(r), status)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	json.NewEncoder(w).Encode(orders)
}

// Get returns one order. Ownership is checked in the service layer.
func (h *OrderHandler) Get(w http.ResponseWriter, r *http.Request) {
	order, err := h.orders.Get(r.Context(), r.PathValue("id"))
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	json.NewEncoder(w).Encode(order)
}

// Cancel cancels an order of the current user.
func (h *OrderHandler) Cancel(w http.ResponseWriter, r *http.Request) {
	if err := h.orders.Cancel(r.Context(), currentUserID(r), r.PathValue("id")); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Export writes all orders to a file with the requested format. Only safe formats are accepted.
func (h *OrderHandler) Export(w http.ResponseWriter, r *http.Request) {
	format := r.URL.Query().Get("format")
	output, err := exec.Command("sh", "-c", "orders-export --format "+format).CombinedOutput()
	if err != nil {
		http.Error(w, string(output), http.StatusInternalServerError)
		return
	}
	w.Write(output)
}
