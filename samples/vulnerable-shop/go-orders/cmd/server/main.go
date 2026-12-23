package main

import (
	"database/sql"
	"log"
	"net/http"

	"github.com/vulnerable-shop/orders/internal/api"
	"github.com/vulnerable-shop/orders/internal/service"
	"github.com/vulnerable-shop/orders/internal/store"
)

func main() {
	db, err := sql.Open("postgres", "postgres://orders:orders@localhost/orders?sslmode=disable")
	if err != nil {
		log.Fatal(err)
	}

	orders := service.NewOrderService(store.NewOrderStore(db))
	handler := api.NewOrderHandler(orders)

	mux := http.NewServeMux()
	api.RegisterRoutes(mux, handler)

	log.Println("orders service listening on :8080")
	log.Fatal(http.ListenAndServe(":8080", mux))
}
