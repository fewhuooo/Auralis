package com.auralis.app.sync;

import tools.jackson.databind.ObjectMapper;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.security.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/sync")
public class SyncController {

    private final SyncService syncService;
    private final ObjectMapper objectMapper;

    public SyncController(SyncService syncService, ObjectMapper objectMapper) {
        this.syncService = syncService;
        this.objectMapper = objectMapper;
    }

    @PostMapping("/push")
    public SyncDtos.PushResponse push(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @Valid @RequestBody SyncDtos.PushRequest request) {
        if (!principal.serverDeviceId().equals(request.serverDeviceId())) {
            throw new DomainException("FORBIDDEN", "Sync device does not match authenticated device");
        }
        var results = syncService.push(principal.userId(), principal.serverDeviceId(), request.toMutations())
                .stream().map(this::toResponse).toList();
        String cursor = syncService.latestCursor(principal.userId()).encode();
        return new SyncDtos.PushResponse(results, cursor);
    }

    @GetMapping("/pull")
    public SyncDtos.PullResponse pull(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "100") @Min(1) @Max(200) int limit) {
        ChangeLogPage page = syncService.pull(principal.userId(), cursor, limit);
        return new SyncDtos.PullResponse(
                page.changes().stream().map(entry -> SyncDtos.ChangeResponse.from(entry, objectMapper)).toList(),
                page.nextCursor().encode(), page.hasMore(), page.resetRequired());
    }

    @GetMapping("/snapshot/pages")
    public SyncDtos.SnapshotPageResponse snapshotPages(
            @AuthenticationPrincipal AuthenticatedUser principal,
            @RequestParam @NotNull SyncResourceType resourceType,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "500") @Min(1) @Max(500) int limit) {
        return syncService.snapshotPage(principal.userId(), resourceType, cursor, limit);
    }

    private SyncDtos.MutationResponse toResponse(SyncDtos.MutationResponse response) {
        return response;
    }
}
