import { describe, expect, test } from "bun:test";
import { codebaseOf, dependenciesOf, describeEntrypoints, entrypointsOf, languages, loadSampleProject } from "../support/codebase";

describe("PHP rules on the sample project", () => {
  const codebase = loadSampleProject();

  test("finds Laravel routes at their controller method, the plain PHP pages and the repository", () => {
    expect(describeEntrypoints(codebase).filter((line) => line.includes("php-reviews/"))).toEqual([
      "database ReviewRepository (database layer) @ php-reviews/app/Repositories/ReviewRepository.php:7",
      "http DELETE /api/reviews/{id} @ php-reviews/app/Http/Controllers/ReviewController.php:50",
      "http GET /api/products/{productId}/reviews @ php-reviews/app/Http/Controllers/ReviewController.php:16",
      "http GET /api/reviews @ php-reviews/app/Http/Controllers/ReviewController.php:23",
      "http POST /api/reviews @ php-reviews/app/Http/Controllers/ReviewController.php:30",
      "http PUT /api/reviews/{id} @ php-reviews/app/Http/Controllers/ReviewController.php:41",
      "http page php-reviews/public/legacy/export.php @ php-reviews/public/legacy/export.php:8",
      "http page php-reviews/public/legacy/preview.php @ php-reviews/public/legacy/preview.php:3",
    ]);
  });

  test("a route inside a group gets the group's prefix and controller, and remembers where it is registered", () => {
    const destroy = entrypointsOf(codebase).find((entrypoint) => entrypoint.name === "DELETE /api/reviews/{id}")!;
    expect(destroy.symbol).toBe("ReviewController.destroy");
    expect(destroy.registration).toEqual({ file: "php-reviews/routes/api.php", line: 12 });
  });

  test("follows imports and required files", () => {
    expect(dependenciesOf(codebase, "php-reviews/app/Http/Controllers/ReviewController.php")).toEqual([
      "php-reviews/app/Services/ReviewService.php",
      "php-reviews/app/Support/ReviewFilters.php",
    ]);
    expect(dependenciesOf(codebase, "php-reviews/app/Services/ReviewService.php")).toContain(
      "php-reviews/app/Repositories/ReviewRepository.php",
    );
    expect(dependenciesOf(codebase, "php-reviews/public/legacy/export.php")).toEqual(["php-reviews/lib/database.php"]);
  });

  test("uses the PHP namespace, and for a plain script its path", () => {
    const intelligence = languages.open(codebase);
    expect(intelligence.namespaceOf(codebase.fileAt("php-reviews/app/Services/ReviewService.php")!)).toBe("App\\Services");
    expect(intelligence.namespaceOf(codebase.fileAt("php-reviews/public/legacy/preview.php")!)).toBe("php-reviews/public/legacy/preview");
  });
});

describe("PHP syntax", () => {
  test("comments, HTML and heredocs are not read as code; strings may span lines", () => {
    const codebase = codebaseOf({
      "routes/web.php": `<p>Route::get('/in-html', 'x');</p>
<?php
// Route::get('/in-line-comment', fn () => 1);
# Route::get('/in-hash-comment', fn () => 1);
/* Route::get('/in-block-comment', fn () => 1); */
$help = <<<TEXT
  Route::get('/in-heredoc', "it's text")
  TEXT;
$sql = "SELECT *
  FROM users -- it's (still the string";
Route::get('/real', function () { return 'ok'; }); // the only route
?>
<p>It's Route::get('/after-the-closing-tag', 'x')</p>
<?php Route::post('/second-block', fn () => 1);
`,
    });

    expect(describeEntrypoints(codebase)).toEqual(["http GET /real @ routes/web.php:11", "http POST /second-block @ routes/web.php:14"]);
  });
});

describe("PHP rules for Laravel", () => {
  test("closures, string actions, nested groups, match and resource routes", () => {
    const codebase = codebaseOf({
      "routes/web.php": `<?php

use App\\Http\\Controllers\\Admin\\UserController;
use App\\Http\\Controllers\\Auth\\LoginController as Login;
use App\\Http\\Controllers\\PhotoController;
use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () {
    return view('welcome');
});
Route::match(['get', 'post'], '/contact', 'ContactController@send');
Route::middleware(['auth'])->get('/profile', ShowProfile::class);

Route::group(['prefix' => 'admin', 'middleware' => 'admin'], function () {
    Route::prefix('users')->group(function () {
        Route::get('{id}', [UserController::class, 'show'])->name('admin.users.show');
        Route::any('search', [UserController::class, 'missing']);
    });
});

// The settings of an inner group belong to that group only.
Route::prefix('shop')->group(static function (): void {
    Route::post('login', Login::class);
    Route::group(['prefix' => 'radio'], static function (): void {
        Route::get('stations', fn () => []);
    });
});

Route::resource('photos', PhotoController::class)->only(['index', 'store', 'destroy']);
Route::apiResource('tags', 'TagController');
Route::view('/about', 'about');
`,
      "app/Http/Controllers/Admin/UserController.php": `<?php
namespace App\\Http\\Controllers\\Admin;

class UserController extends Controller
{
    public function show(int $id) {}
}
`,
      "app/Http/Controllers/Auth/LoginController.php": "<?php\nnamespace App\\Http\\Controllers\\Auth;\n\nclass LoginController\n{\n    public function __invoke() {}\n}\n",
      "app/Http/Controllers/ContactController.php": `<?php
namespace App\\Http\\Controllers;

class ContactController
{
    public function send() {}
}
`,
      "app/Http/Controllers/ShowProfile.php": `<?php
namespace App\\Http\\Controllers;

final class ShowProfile
{
    public function __invoke() {}
}
`,
      "app/Http/Controllers/PhotoController.php": `<?php
namespace App\\Http\\Controllers;

class PhotoController
{
    public function index() {}
    public function show($id) {}
    public function store() {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http ANY /admin/users/search @ app/Http/Controllers/Admin/UserController.php:4", // no such method: the class
      "http GET / @ routes/web.php:8",
      "http GET /admin/users/{id} @ app/Http/Controllers/Admin/UserController.php:6",
      "http GET /photos @ app/Http/Controllers/PhotoController.php:6",
      "http GET /profile @ app/Http/Controllers/ShowProfile.php:6",
      "http GET /shop/radio/stations @ routes/web.php:25",
      "http GET|POST /contact @ app/Http/Controllers/ContactController.php:6",
      "http POST /photos @ app/Http/Controllers/PhotoController.php:8",
      "http POST /shop/login @ app/Http/Controllers/Auth/LoginController.php:6", // imported under another name
      "http RESOURCE /tags @ routes/web.php:30", // TagController is not in the project
    ]);
  });

  test("artisan commands, console routes, scheduled tasks and queue jobs", () => {
    const codebase = codebaseOf({
      "app/Console/Commands/PruneOrders.php": `<?php
namespace App\\Console\\Commands;

use Illuminate\\Console\\Command;

class PruneOrders extends Command
{
    protected $signature = 'orders:prune {--days=30}';

    public function handle(): int { return 0; }
}
`,
      "app/Jobs/SendInvoice.php": `<?php
namespace App\\Jobs;

class SendInvoice implements ShouldQueue
{
    use Dispatchable, Queueable;

    public function __construct(public int $orderId) {}

    public function handle(Mailer $mailer): void {}
}
`,
      "app/Jobs/QueuedJob.php": "<?php\nnamespace App\\Jobs;\n\nabstract class QueuedJob implements ShouldQueue\n{\n    public function handle(): void {}\n}\n",
      "app/Jobs/ResizePhoto.php": "<?php\nnamespace App\\Jobs;\n\nclass ResizePhoto extends QueuedJob\n{\n    public function handle(): void {}\n}\n",
      "routes/console.php": `<?php
Artisan::command('cache:warm {store}', function (string $store) {
    $this->info('done');
});
Schedule::call(function () { DB::table('sessions')->delete(); })->daily();
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "cli command cache:warm @ routes/console.php:2",
      "cli command orders:prune @ app/Console/Commands/PruneOrders.php:10",
      "database console.php (database layer) @ routes/console.php:5",
      "message-consumer queue job ResizePhoto @ app/Jobs/ResizePhoto.php:6", // a job through its base class
      "message-consumer queue job SendInvoice @ app/Jobs/SendInvoice.php:10",
      "scheduled-job scheduled task @ routes/console.php:5",
    ]);
  });
});

describe("PHP rules for Symfony", () => {
  test("route attributes with a class prefix, docblock annotations and single-action controllers", () => {
    const codebase = codebaseOf({
      "src/Controller/OrderController.php": `<?php
namespace App\\Controller;

use Symfony\\Component\\Routing\\Attribute\\Route;

#[Route('/orders', name: 'orders_')]
final class OrderController extends AbstractController
{
    public function __construct(#[Autowire('%kernel.project_dir%')] private string $projectDir) {}

    #[Route('/{id}', name: 'show', methods: ['GET', 'HEAD'])]
    #[Route('/by-number/{number}', name: 'show_by_number', methods: ['GET'])]
    public function show(int $id): Response {}

    #[IsGranted('ROLE_ADMIN')]
    #[Route(name: 'create', path: '', methods: 'POST')]
    public function create(Request $request): Response {}

    private function helper(): void {}
}
`,
      "src/Controller/LegacyController.php": `<?php
namespace App\\Controller;

class LegacyController
{
    /**
     * Lists the invoices.
     *
     * @Route("/invoices", methods={"GET"})
     * @param Request $request
     */
    public function invoices(Request $request) {}
}
`,
      "src/Controller/Health.php": `<?php
namespace App\\Controller;

#[Route('/health')]
class Health
{
    public function __invoke(): Response {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http ANY /health @ src/Controller/Health.php:7",
      "http GET /invoices @ src/Controller/LegacyController.php:12",
      "http GET /orders/by-number/{number} @ src/Controller/OrderController.php:13",
      "http GET|HEAD /orders/{id} @ src/Controller/OrderController.php:13",
      "http POST /orders @ src/Controller/OrderController.php:17",
    ]);
  });

  test("console commands, message handlers, scheduled tasks and Doctrine repositories", () => {
    const codebase = codebaseOf({
      "src/Command/ImportUsers.php": `<?php
namespace App\\Command;

#[AsCommand(name: 'app:import-users', description: 'Imports users')]
class ImportUsers extends Command
{
    protected function execute(InputInterface $input, OutputInterface $output): int { return 0; }
}
`,
      "src/Command/BaseCommand.php": "<?php\nnamespace App\\Command;\n\nabstract class BaseCommand extends Command {}\n",
      "src/MessageHandler/SmsHandler.php": `<?php
namespace App\\MessageHandler;

#[AsMessageHandler]
final class SmsHandler
{
    public function __invoke(SmsNotification $message): void {}
}
`,
      "src/Scheduler/Cleanup.php": `<?php
namespace App\\Scheduler;

#[AsCronTask('0 3 * * *')]
class Cleanup
{
    public function __invoke(): void {}
}
`,
      "src/Repository/OrderRepository.php": `<?php
namespace App\\Repository;

class OrderRepository extends ServiceEntityRepository
{
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "cli command app:import-users @ src/Command/ImportUsers.php:7",
      "database OrderRepository (database layer) @ src/Repository/OrderRepository.php:4",
      "message-consumer message handler SmsHandler @ src/MessageHandler/SmsHandler.php:7",
      "scheduled-job scheduled task Cleanup @ src/Scheduler/Cleanup.php:7",
    ]);
  });
});

describe("PHP rules for other routers", () => {
  test("Slim, Lumen, CodeIgniter and FastRoute", () => {
    const codebase = codebaseOf({
      "slim/routes.php": `<?php
use App\\Action\\ListUsers;

return function (App $app) {
    $app->get('/users', ListUsers::class);
    $app->group('/api', function (RouteCollectorProxy $group) {
        $group->post('/users', \\App\\Action\\UserActions::class . ':create');
        $group->map(['PUT', 'PATCH'], '/users/{id}', 'App\\Action\\UserActions:update');
    });
    $container = $app->getContainer();
    $logger = $app->get('logger');
};
`,
      "slim/ListUsers.php": "<?php\nnamespace App\\Action;\n\nclass ListUsers\n{\n    public function __invoke($request, $response) {}\n}\n",
      "slim/UserActions.php": `<?php
namespace App\\Action;

class UserActions
{
    public function create($request, $response) {}
    public function update($request, $response) {}
}
`,
      "lumen/routes/web.php": `<?php
$router->group(['prefix' => 'v1'], function () use ($router) {
    $router->get('orders/{id}', ['middleware' => 'auth', 'uses' => 'OrderController@show']);
    $page = $request->get('page', 1);
});
`,
      "lumen/app/Http/Controllers/OrderController.php": "<?php\nnamespace App\\Http\\Controllers;\n\nclass OrderController\n{\n    public function show($id) {}\n}\n",
      "codeigniter/app/Config/Routes.php": "<?php\n$routes->get('news/(:segment)', 'News::view');\n",
      "codeigniter/app/Controllers/News.php": "<?php\nnamespace App\\Controllers;\n\nclass News extends BaseController\n{\n    public function view($slug) {}\n}\n",
      "fastroute/index.php": `<?php
$dispatcher = FastRoute\\simpleDispatcher(function (FastRoute\\RouteCollector $r) {
    $r->addRoute('GET', '/articles', 'list_articles');
});

function list_articles() {}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http GET /articles @ fastroute/index.php:6",
      "http GET /news/(:segment) @ codeigniter/app/Controllers/News.php:6",
      "http GET /users @ slim/ListUsers.php:6",
      "http GET /v1/orders/{id} @ lumen/app/Http/Controllers/OrderController.php:6",
      "http POST /api/users @ slim/UserActions.php:6",
      "http PUT|PATCH /api/users/{id} @ slim/UserActions.php:7",
    ]);
  });

  test("gRPC services and websocket servers", () => {
    const codebase = codebaseOf({
      "src/GreeterService.php": `<?php
namespace App;

use Spiral\\RoadRunner\\GRPC;

class GreeterService implements GreeterInterface
{
    public function SayHello(GRPC\\ContextInterface $ctx, HelloRequest $in): HelloReply {}
}
`,
      "src/Chat.php": `<?php
namespace App;

class Chat implements MessageComponentInterface
{
    public function onOpen(ConnectionInterface $conn) {}
    public function onMessage(ConnectionInterface $from, $msg) {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "grpc gRPC GreeterService/SayHello @ src/GreeterService.php:8",
      "websocket websocket Chat @ src/Chat.php:7",
    ]);
  });
});

describe("PHP rules for WordPress", () => {
  test("AJAX actions, form actions and REST routes", () => {
    const codebase = codebaseOf({
      "plugin/plugin.php": `<?php
add_action('wp_ajax_save_note', 'notes_save');
add_action('wp_ajax_nopriv_save_note', 'notes_save');
add_action('admin_post_export_notes', [Notes_Admin::class, 'export']);
add_action('init', 'notes_register_types');
add_action('rest_api_init', function () {
    register_rest_route('notes/v1', '/items/(?P<id>\\d+)', array(
        'methods' => WP_REST_Server::DELETABLE,
        'callback' => 'notes_delete',
        'permission_callback' => '__return_true',
    ));
});

function notes_save() { global $wpdb; }
function notes_delete(WP_REST_Request $request) {}
function notes_register_types() {}
`,
      "plugin/admin.php": `<?php
class Notes_Admin
{
    public function __construct() {
        add_action('wp_ajax_purge_notes', array($this, 'purge'));
    }
    public static function export() {}
    public function purge() {}
}
`,
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "http ANY /wp-admin/admin-ajax.php?action=purge_notes @ plugin/admin.php:8",
      "http ANY /wp-admin/admin-ajax.php?action=save_note @ plugin/plugin.php:14",
      "http ANY /wp-admin/admin-ajax.php?action=save_note @ plugin/plugin.php:14",
      "http ANY /wp-admin/admin-post.php?action=export_notes @ plugin/admin.php:7",
      "http DELETE /wp-json/notes/v1/items/(?P<id>\\d+) @ plugin/plugin.php:15",
    ]);
    const withoutLogin = entrypointsOf(codebase).filter((entrypoint) => entrypoint.details?.includes("not logged in"));
    expect(withoutLogin).toHaveLength(1);
  });
});

describe("PHP rules for code without a framework", () => {
  test("pages that read the request, command line scripts and the front controller", () => {
    const codebase = codebaseOf({
      "public/login.php": `<?php
require_once dirname(__DIR__) . '/inc/db.php';

$user = find_user($_POST['name']);
`,
      "public/track.php": "<?php\nlog_visit($_SERVER['HTTP_REFERER'], $_SERVER['REMOTE_ADDR']);\n",
      "public/index.php": `<?php
require __DIR__ . '/../vendor/autoload.php';

$kernel = new Kernel('prod', false);
$kernel->handle(Request::createFromGlobals())->send();
`,
      "inc/db.php": `<?php
function find_user($name) {
    global $db;
    return $db->query("SELECT * FROM users WHERE name = '$name'");
}

function current_page() {
    return (int) ($_GET['page'] ?? 1);
}
`,
      "bin/reindex.php": "#!/usr/bin/env php\n<?php\nreindex_all();\n",
      "bin/import.php": "<?php\n$file = $argv[1];\nimport_file($file);\n",
      "templates/row.phtml": "<tr><td><?= htmlspecialchars($row['name']) ?></td></tr>\n",
    });

    expect(describeEntrypoints(codebase)).toEqual([
      "cli script bin/import.php @ bin/import.php:2",
      "cli script bin/reindex.php @ bin/reindex.php:1",
      "database db.php (database layer) @ inc/db.php:4", // reads $_GET only inside a function: a library, not a page
      "http page public/login.php @ public/login.php:4",
      "http page public/track.php @ public/track.php:2",
      "main front controller public/index.php @ public/index.php:5",
    ]);
  });
});

describe("PHP dependencies", () => {
  test("aliases, grouped imports, full names, the same namespace and implementations of an interface", () => {
    const codebase = codebaseOf({
      "src/Http/CheckoutController.php": `<?php
namespace Shop\\Http;

use Shop\\Billing\\{Invoice, TaxCalculator as Tax};
use Shop\\Payments\\Gateway;
use function Shop\\Support\\money;

class CheckoutController
{
    use ValidatesInput;

    public function pay(Gateway $gateway) {
        $total = Tax::add(new Invoice());
        return \\Shop\\Support\\Audit::log($total);
    }
}
`,
      "src/Http/ValidatesInput.php": "<?php\nnamespace Shop\\Http;\n\ntrait ValidatesInput {}\n",
      "src/Http/Unrelated.php": "<?php\nnamespace Shop\\Http;\n\nclass Unrelated {}\n",
      "src/Billing/Invoice.php": "<?php\nnamespace Shop\\Billing;\n\nclass Invoice {}\n",
      "src/Billing/TaxCalculator.php": "<?php\nnamespace Shop\\Billing;\n\nclass TaxCalculator {}\n",
      "src/Payments/Gateway.php": "<?php\nnamespace Shop\\Payments;\n\ninterface Gateway {}\n",
      "src/Payments/StripeGateway.php": "<?php\nnamespace Shop\\Payments;\n\nfinal class StripeGateway extends BaseGateway implements Gateway, \\JsonSerializable {}\n",
      "src/Support/Audit.php": "<?php\nnamespace Shop\\Support;\n\nclass Audit {}\n",
    });

    expect(dependenciesOf(codebase, "src/Http/CheckoutController.php")).toEqual([
      "src/Billing/Invoice.php",
      "src/Billing/TaxCalculator.php",
      "src/Http/ValidatesInput.php",
      "src/Payments/Gateway.php",
      "src/Support/Audit.php",
    ]);
    expect(dependenciesOf(codebase, "src/Payments/Gateway.php")).toEqual(["src/Payments/StripeGateway.php"]);
  });

  test("included files, also when the path starts with a variable", () => {
    const codebase = codebaseOf({
      "public/admin/users.php": `<?php
require_once __DIR__ . '/../../inc/auth.php';
include dirname(__FILE__) . '/menu.php';
include(dirname(__DIR__, 2) . '/inc/layout/header.php');
require ROOT_PATH . '/inc/db.php';
include 'pages/' . $page . '.php';
`,
      "public/admin/menu.php": "<?php\n",
      "inc/auth.php": "<?php\n",
      "inc/db.php": "<?php\n",
      "inc/layout/header.php": "<?php\n",
      "pages/home.php": "<?php\n",
    });

    expect(dependenciesOf(codebase, "public/admin/users.php")).toEqual([
      "inc/auth.php",
      "inc/db.php",
      "inc/layout/header.php",
      "public/admin/menu.php",
    ]);
  });

  test("the templates a controller renders", () => {
    const codebase = codebaseOf({
      "app/Http/Controllers/OrderController.php": `<?php
namespace App\\Http\\Controllers;

class OrderController
{
    public function show() { return view('orders.show', ['order' => 1]); }
}
`,
      "resources/views/orders/show.blade.php": "@extends('layouts.app')\n<h1>{!! $order->note !!}</h1>\n@include('orders.partials.lines')\n",
      "resources/views/layouts/app.blade.php": "<html>@yield('content')</html>\n",
      "resources/views/orders/partials/lines.blade.php": "<ul></ul>\n",
      "src/Controller/InvoiceController.php": `<?php
namespace App\\Controller;

class InvoiceController
{
    public function show() { return $this->render('invoice/show.html.twig'); }
}
`,
      "templates/invoice/show.html.twig": "<h1>{{ invoice.number|raw }}</h1>\n",
    });

    expect(dependenciesOf(codebase, "app/Http/Controllers/OrderController.php")).toEqual(["resources/views/orders/show.blade.php"]);
    expect(dependenciesOf(codebase, "resources/views/orders/show.blade.php")).toEqual([
      "resources/views/layouts/app.blade.php",
      "resources/views/orders/partials/lines.blade.php",
    ]);
    expect(dependenciesOf(codebase, "src/Controller/InvoiceController.php")).toEqual(["templates/invoice/show.html.twig"]);
  });
});
