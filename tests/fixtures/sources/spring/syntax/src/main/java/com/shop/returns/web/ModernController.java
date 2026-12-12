package com.shop.returns.web;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Written with the newer parts of the language, and with things that only look like code.
 *
 * @RestController in a comment is a comment.
 */
// @RequestMapping("/commented-out")
@RestController
@RequestMapping("/modern")
public class ModernController {

    /* @GetMapping("/in-a-block-comment") public String no() { return ""; } */

    private static final String HELP = """
        @RestController
        @GetMapping("/in-a-text-block")
        public String looksLikeCode() { return "}"; }
        """;

    private static final String DECOY = "@RestController @GetMapping(\"/in-a-string\") { ( [";
    private static final char BRACE = '{';
    private static final char QUOTE = '\'';

    sealed interface Outcome permits Accepted, Refused {
    }

    record Accepted(String label, List<String> items) implements Outcome {
        Accepted {
            items = List.copyOf(items);
        }
    }

    record Refused(String reason) implements Outcome {
    }

    enum Reason {
        DAMAGED("damaged") {
            @Override
            String text() {
                return "It arrived damaged";
            }
        },
        UNWANTED("unwanted");

        private final String code;

        Reason(String code) {
            this.code = code;
        }

        String text() {
            return code;
        }
    }

    private final Map<String, Function<String, ? extends Outcome>> handlers = Map.of("a", (String id) -> new Refused(id));

    @GetMapping("/{id}")
    public <T extends Comparable<T>> String outcome(@PathVariable final String id) {
        var outcome = handlers.get("a").apply(id);
        return switch (outcome) {
            case Accepted accepted when accepted.items().size() > 2 -> accepted.label();
            case Accepted accepted -> "accepted";
            case Refused(String reason) -> reason;
        };
    }

    @GetMapping(value = {"/reasons", "/reasons/"}, produces = "application/json")
    public List<Reason> reasons() {
        return List.of(Reason.values());
    }

    @Deprecated(since = "2", forRemoval = true)
    @GetMapping(path = "/legacy")
    public String legacy() {
        if (HELP instanceof String s && !s.isEmpty()) {
            return s;
        }
        return DECOY + BRACE + QUOTE;
    }
}
