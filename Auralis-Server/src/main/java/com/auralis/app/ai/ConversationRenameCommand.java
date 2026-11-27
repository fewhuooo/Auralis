package com.auralis.app.ai;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ConversationRenameCommand(
        @NotBlank @Size(max = 240) String title,
        @Min(0) long baseVersion) {
}
