import { describe, expect, test } from "bun:test";
import { codebaseOf, dependenciesOf, describeEntrypoints, entrypointsOf, languages, loadSampleProject } from "../support/codebase";

describe("Go rules on the sample project", () => {
  const codebase = loadSampleProject();
  const goEntrypoints = describeEntrypoints(codebase).filter((line) => line.includes("go-orders/"));

  test("finds routes at their handler, the main function and the database layer", () => {
    expect(goEntrypoints).toEqual([
      "database OrderStore (database layer) @ go-orders/internal/store/order_store.go:19",
      "http GET /admin/export @ go-orders/internal/api/order_handler.go:50",
      "http GET /orders @ go-orders/internal/api/order_handler.go:20",
      "http GET /orders/{id} @ go-orders/internal/api/order_handler.go:31",
      "http POST /orders/{id}/cancel @ go-orders/internal/api/order_handler.go:41",
      "main main (github.com/vulnerable-shop/orders/cmd/server) @ go-orders/cmd/server/main.go:13",
    ]);
  });

  test("remembers where a route is registered", () => {
    const list = entrypointsOf(codebase).find((entrypoint) => entrypoint.name === "GET /orders")!;
    expect(list.symbol).toBe("OrderHandler.List");
    expect(list.registration).toEqual({ file: "go-orders/internal/api/routes.go", line: 7 });
  });

  test("follows package imports, same-package names and interface implementations", () => {
    expect(dependenciesOf(codebase, "go-orders/internal/api/order_handler.go")).toEqual([
      "go-orders/internal/api/middleware.go",
      "go-orders/internal/service/order_service.go",
    ]);
    // order_service.go declares the OrderRepository interface; OrderStore implements it in another package.
    expect(dependenciesOf(codebase, "go-orders/internal/service/order_service.go")).toEqual([
      "go-orders/internal/store/order_store.go",
    ]);
  });

  test("uses the module path as namespace", () => {
    const file = codebase.fileAt("go-orders/internal/store/order_store.go")!;
    expect(languages.open(codebase).namespaceOf(file)).toBe("github.com/vulnerable-shop/orders/internal/store");
  });
});

describe("Go rules for other frameworks", () => {
  test("gin groups, gorilla methods and inline handlers", () => {
    const codebase = codebaseOf({
      "go.mod": "module example.com/app\n",
      "main.go": `package main

import (
	"net/http"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/mux"
)

func setup(r *gin.Engine, m *mux.Router) {
	v1 := r.Group("/api/v1")
	users := v1.Group("/users")
	users.GET("/:id", getUser)
	users.POST("", auth(), func(c *gin.Context) { c.Status(201) })
	m.HandleFunc("/legacy", legacyHandler).Methods("GET", "POST")
	resp, _ := http.Post("https://partner.example/api", "application/json", nil)
	_ = resp
}

func getUser(c *gin.Context) {}

func legacyHandler(w http.ResponseWriter, r *http.Request) {}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http GET /api/v1/users/:id @ main.go:19",
      "http GET|POST /legacy @ main.go:21",
      "http POST /api/v1/users @ main.go:13",
    ]);
  });

  test("gRPC services, cobra commands, ServeHTTP and cron jobs", () => {
    const codebase = codebaseOf({
      "go.mod": "module example.com/app\n",
      "server.go": `package app

type greeter struct {
	pb.UnimplementedGreeterServer
}

func (g *greeter) SayHello(ctx context.Context, in *pb.HelloRequest) (*pb.HelloReply, error) { return nil, nil }
func (g *greeter) helper() {}

type proxy struct{}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {}
`,
      "cmd.go": `package app

var importCmd = &cobra.Command{
	Use:   "import [file]",
	Short: "Imports a file",
	RunE:  runImport,
}

var rootCmd = &cobra.Command{Use: "app"}

func runImport(cmd *cobra.Command, args []string) error { return nil }

func schedule(c *cron.Cron) {
	c.AddFunc("@hourly", cleanup)
}

func cleanup() {}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "cli command import @ cmd.go:11",
      "grpc gRPC Greeter/SayHello @ server.go:7",
      "http proxy.ServeHTTP @ server.go:12",
      "scheduled-job cron @hourly @ cmd.go:17",
    ]);
  });

  test("does not report commented-out routes", () => {
    const codebase = codebaseOf({
      "go.mod": "module example.com/app\n",
      "routes.go": `package app

func routes(mux *http.ServeMux) {
	// mux.HandleFunc("/old", oldHandler)
	/* mux.HandleFunc("/older", olderHandler) */
}
`,
    });
    expect(describeEntrypoints(codebase)).toEqual([]);
  });
});
