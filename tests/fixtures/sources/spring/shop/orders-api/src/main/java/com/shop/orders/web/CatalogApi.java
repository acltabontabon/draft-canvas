package com.shop.orders.web;

import com.shop.catalog.generated.CatalogPaths;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;

/** The catalog's HTTP interface: the mappings are declared here, and served by whoever implements it. */
public interface CatalogApi {

    String BASE = "/catalog";
    String ITEM = "/items/{sku}";

    @GetMapping(BASE + "/items")
    List<String> items();

    @GetMapping(BASE + ITEM)
    String item(@PathVariable String sku);

    @GetMapping(CatalogPaths.FEATURED)
    List<String> featured();
}
