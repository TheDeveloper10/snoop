package api

import "net/http"

// RegisterRoutes wires every HTTP route of the orders service.
func RegisterRoutes(mux *http.ServeMux, orderHandler *OrderHandler) {
	mux.HandleFunc("GET /orders", RequireUser(orderHandler.List))
	mux.HandleFunc("GET /orders/{id}", RequireUser(orderHandler.Get))
	mux.HandleFunc("POST /orders/{id}/cancel", RequireUser(orderHandler.Cancel))
	mux.HandleFunc("GET /admin/export", RequireAdmin(orderHandler.Export))
}
