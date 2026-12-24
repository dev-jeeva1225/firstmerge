package dev.firstmerge.api.health;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.web.servlet.MockMvc;

// A slice: only this controller, so no database. Security filters are off here because the
// slice would load Spring's default (locked) config; AuthIntegrationTest checks /livez is open.
@WebMvcTest(LivenessController.class)
@AutoConfigureMockMvc(addFilters = false)
class LivenessControllerTest {

    @Autowired
    MockMvc mvc;

    @Test
    void livezAnswersWithoutTheDatabase() throws Exception {
        mvc.perform(get("/livez"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("ok"));
    }
}
