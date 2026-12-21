package com.auralis.app.review;

import com.auralis.app.shared.security.AuthenticatedUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/reviews")
public class ReviewController {

    private final ReviewService reviewService;

    public ReviewController(ReviewService reviewService) {
        this.reviewService = reviewService;
    }

    @PostMapping("/records")
    public ReviewDtos.RecordResponse record(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ReviewDtos.RecordRequest request) {
        return reviewService.recordReview(user.userId(), request);
    }

    @PostMapping("/undo")
    public ReviewDtos.UndoResponse undo(
            @AuthenticationPrincipal AuthenticatedUser user,
            @Valid @RequestBody ReviewDtos.UndoRequest request) {
        return reviewService.undoReview(user.userId(), request);
    }

    @PutMapping("/subjects/{subjectId}/settings")
    public ReviewDtos.SubjectSettingView updateSubjectSettings(
            @AuthenticationPrincipal AuthenticatedUser user,
            @PathVariable UUID subjectId,
            @Valid @RequestBody ReviewDtos.SubjectSettingRequest request) {
        return reviewService.updateSubjectSettings(user.userId(), subjectId, request);
    }

    @GetMapping("/changes")
    public ReviewDtos.ChangesResponse changes(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam(defaultValue = "0") @Min(0) long afterSeq,
            @RequestParam(defaultValue = "100") @Min(1) @Max(200) int limit) {
        return reviewService.changes(user.userId(), afterSeq, limit);
    }
}
