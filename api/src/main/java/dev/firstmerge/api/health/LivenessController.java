package dev.firstmerge.api.health;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Liveness only: answers without touching the database, so a sleeping Neon compute
 * never makes Render restart the instance. Readiness lives at /actuator/health.
 */
@RestController
class LivenessController {

    @GetMapping("/livez")
    Map<String, String> livez() {
        return Map.of("status", "ok");
    }
}
