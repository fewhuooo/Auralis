package com.auralis.app;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
@AutoConfigureMockMvc
class SyncControllerTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Test
    void syncRoutesRequireAuthentication() throws Exception {
        mockMvc.perform(get("/api/sync/pull")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/sync/snapshot/pages").param("resourceType", "SUBJECT"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/sync/push")
                        .contentType(APPLICATION_JSON)
                        .content("{\"serverDeviceId\":\"00000000-0000-0000-0000-000000000001\",\"mutations\":[]}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void monolithicSnapshotRouteIsNotMapped() {
        var routePatterns = handlerMapping.getHandlerMethods().keySet().stream()
                .flatMap(mapping -> mapping.getPatternValues().stream())
                .collect(Collectors.toSet());

        assertThat(routePatterns).doesNotContain("/api/sync/snapshot");
        assertThat(routePatterns).contains("/api/sync/snapshot/pages", "/api/sync/pull", "/api/sync/push");
    }
}
