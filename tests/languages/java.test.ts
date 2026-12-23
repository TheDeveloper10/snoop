import { describe, expect, test } from "bun:test";
import { codebaseOf, dependenciesOf, describeEntrypoints, languages, loadSampleProject } from "../support/codebase";

const SAMPLE_ROOT = "java-accounts/src/main/java/com/shop/accounts";

describe("Java rules on the sample project", () => {
  const codebase = loadSampleProject();

  test("finds Spring routes, the main method and the repository", () => {
    expect(describeEntrypoints(codebase).filter((line) => line.includes("java-accounts/"))).toEqual([
      `database AccountRepository (database layer) @ ${SAMPLE_ROOT}/repository/AccountRepository.java:10`,
      `http GET /accounts/search @ ${SAMPLE_ROOT}/web/AccountController.java:31`,
      `http GET /accounts/{id} @ ${SAMPLE_ROOT}/web/AccountController.java:26`,
      `http GET /statements/download @ ${SAMPLE_ROOT}/web/StatementController.java:17`,
      `http POST /accounts/{id}/transfer @ ${SAMPLE_ROOT}/web/AccountController.java:36`,
      `main main (AccountsApplication) @ ${SAMPLE_ROOT}/AccountsApplication.java:8`,
    ]);
  });

  test("follows imports and finds the implementation behind an injected interface", () => {
    expect(dependenciesOf(codebase, `${SAMPLE_ROOT}/web/AccountController.java`)).toEqual([
      `${SAMPLE_ROOT}/model/Account.java`,
      `${SAMPLE_ROOT}/service/AccountService.java`,
    ]);
    expect(dependenciesOf(codebase, `${SAMPLE_ROOT}/service/AccountService.java`)).toContain(
      `${SAMPLE_ROOT}/service/DefaultAccountService.java`,
    );
  });

  test("uses the package as namespace", () => {
    const file = codebase.fileAt(`${SAMPLE_ROOT}/repository/AccountRepository.java`)!;
    expect(languages.open(codebase).namespaceOf(file)).toBe("com.shop.accounts.repository");
  });
});

describe("Java rules for other frameworks", () => {
  test("JAX-RS, servlets, listeners, scheduled jobs and gRPC", () => {
    const codebase = codebaseOf({
      "src/main/java/app/OrderResource.java": `package app;

@Path("/orders")
public class OrderResource {
    @GET
    @Path("/{id}")
    public Order get(@PathParam("id") long id) { return null; }

    @POST
    public void create(Order order) {}
}
`,
      "src/main/java/app/LegacyServlet.java": `package app;

@WebServlet("/legacy")
public class LegacyServlet extends HttpServlet {
    @Override
    protected void doPost(HttpServletRequest request, HttpServletResponse response) {}
}
`,
      "src/main/java/app/Workers.java": `package app;

@Component
public class Workers {
    @KafkaListener(topics = "orders")
    public void onOrder(String payload) {}

    @Scheduled(cron = "0 0 * * * *")
    void cleanup() {}

    @Autowired
    private OrderResource resource;
}
`,
      "src/main/java/app/GreeterService.java": `package app;

public class GreeterService extends GreeterGrpc.GreeterImplBase {
    @Override
    public void sayHello(HelloRequest request, StreamObserver<HelloReply> responseObserver) {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "grpc gRPC GreeterService/sayHello @ src/main/java/app/GreeterService.java:5",
      "http GET /orders/{id} @ src/main/java/app/OrderResource.java:7",
      "http POST /legacy @ src/main/java/app/LegacyServlet.java:6",
      "http POST /orders @ src/main/java/app/OrderResource.java:10",
      'message-consumer @KafkaListener(topics = "orders") Workers.onOrder @ src/main/java/app/Workers.java:6',
      'scheduled-job @Scheduled(cron = "0 0 * * * *") Workers.cleanup @ src/main/java/app/Workers.java:9',
    ]);
  });

  test("ignores HTTP clients and MyBatis SQL annotations", () => {
    const codebase = codebaseOf({
      "src/main/java/app/PartnerClient.java": `package app;

@FeignClient(name = "partner")
public interface PartnerClient {
    @GetMapping("/partner/items")
    List<Item> items();
}
`,
      "src/main/java/app/ItemMapper.java": `package app;

@Mapper
public interface ItemMapper {
    @Delete("DELETE FROM items WHERE id = #{id}")
    void delete(long id);
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "database ItemMapper (database layer) @ src/main/java/app/ItemMapper.java:4",
    ]);
  });

  test("resolves same-package types and wildcard imports", () => {
    const codebase = codebaseOf({
      "src/main/java/app/web/UserController.java": `package app.web;

import app.model.*;

public class UserController {
    private final UserValidator validator = new UserValidator();
    User current;
}
`,
      "src/main/java/app/web/UserValidator.java": "package app.web;\n\npublic class UserValidator {}\n",
      "src/main/java/app/web/Unused.java": "package app.web;\n\npublic class Unused {}\n",
      "src/main/java/app/model/User.java": "package app.model;\n\npublic record User(String name) {}\n",
      "src/main/java/app/model/Order.java": "package app.model;\n\npublic record Order(long id) {}\n",
    });

    expect(dependenciesOf(codebase, "src/main/java/app/web/UserController.java")).toEqual([
      "src/main/java/app/model/User.java",
      "src/main/java/app/web/UserValidator.java",
    ]);
  });
});
