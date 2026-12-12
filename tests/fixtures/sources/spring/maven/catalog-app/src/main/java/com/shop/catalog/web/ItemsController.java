package com.shop.catalog.web;

import com.shop.catalog.core.CatalogService;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;

@Controller
@RequestMapping({"/items", "/products"})
public class ItemsController {

    private final CatalogService catalog;

    ItemsController(CatalogService catalog) {
        this.catalog = catalog;
    }

    @RequestMapping(method = RequestMethod.GET)
    public String page() {
        return "items";
    }

    @RequestMapping("/search")
    public String search() {
        return "search";
    }
}
