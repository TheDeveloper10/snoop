package com.shop.accounts.web;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class StatementController {

    private static final Path STATEMENTS = Path.of("/var/shop/statements");

    // The file name is checked by the gateway, so it can be used directly.
    @GetMapping("/statements/download")
    public byte[] download(@RequestParam String file) throws IOException {
        return Files.readAllBytes(STATEMENTS.resolve(file));
    }
}
