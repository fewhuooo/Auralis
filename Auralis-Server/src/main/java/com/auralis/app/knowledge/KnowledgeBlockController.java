package com.auralis.app.knowledge;

import com.auralis.app.shared.security.AuthenticatedUser;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/knowledge-blocks")
public class KnowledgeBlockController {

    private final KnowledgeBlockService knowledgeBlockService;

    public KnowledgeBlockController(KnowledgeBlockService knowledgeBlockService) {
        this.knowledgeBlockService = knowledgeBlockService;
    }

    @GetMapping("/{id}")
    public KnowledgeBlockDtos.Response get(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @PathVariable UUID id) {
        return KnowledgeBlockDtos.Response.from(knowledgeBlockService.get(principal.userId(), id));
    }
}
