package com.auralis.app.focus;

import com.auralis.app.shared.security.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/focus-sessions")
public class FocusSessionController {
    private final FocusSessionService service;

    public FocusSessionController(FocusSessionService service) {
        this.service = service;
    }

    @GetMapping
    public FocusSessionPage list(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam(defaultValue = "0") @Min(0) long afterSeq,
            @RequestParam(defaultValue = "200") @Min(1) @Max(500) int limit) {
        return service.listAfterSeq(user.userId(), afterSeq, limit);
    }

    @PostMapping
    public FocusSessionView create(@AuthenticationPrincipal AuthenticatedUser user,
                                   @Valid @RequestBody FocusSessionCommand command) {
        return service.record(user.userId(), command);
    }
}
