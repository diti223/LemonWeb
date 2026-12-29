import { describe, expect, it } from "vitest";
import { createPublishRecipeUseCase } from "../../src/application/publish-recipe.ts";
import {
  FIXED_NOW,
  fixedClock,
  fixedPublishingPolicy,
  InMemoryPublishedRecipeRepository,
  makeIngredient,
  makePublishRecipeCommand,
  makeStoredPublishedRecipe,
} from "../support/published-recipe-fixtures.ts";

describe("PublishRecipeUseCase", () => {
  it("publishes a stored recipe with author ownership", async () => {
    const repository = new InMemoryPublishedRecipeRepository();
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      optionalIngredients: [makeIngredient("Basil")],
    }));

    expect(result.status).toBe("published");
    if (result.status !== "published") {
      return;
    }

    expect(result.created).toBe(true);
    expect(result.recipe.authorId).toBe("abc123xyz789");
    expect(result.recipe.slug).toBe("chili-con-carne-a3f8b2c1");
    expect(result.recipe.canonicalUrl).toBe("https://recipes.lemonnutrition.eu/recipes/chili-con-carne-a3f8b2c1");
    expect(result.recipe.publishedAt).toBe(FIXED_NOW);
    expect(result.recipe.optionalIngredients.map((ingredient) => ingredient.foodItem.name)).toEqual([
      "Basil",
    ]);
  });

  it("allows the same author to republish an existing recipe id", async () => {
    const existingRecipe = makeStoredPublishedRecipe({
      title: "Old Chili",
    });
    const repository = new InMemoryPublishedRecipeRepository([existingRecipe]);
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      title: "Updated Chili",
    }));

    expect(result.status).toBe("published");
    if (result.status !== "published") {
      return;
    }

    expect(result.created).toBe(false);
    expect(result.recipe.title).toBe("Updated Chili");
    expect(result.recipe.slug).toBe("updated-chili-a3f8b2c1");
  });

  it("rejects a different author from overwriting an existing recipe id", async () => {
    const repository = new InMemoryPublishedRecipeRepository([
      makeStoredPublishedRecipe(),
    ]);
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      authorId: "different999",
    }));

    expect(result.status).toBe("forbidden");
    if (result.status !== "forbidden") {
      return;
    }

    expect(result.existingRecipe.authorId).toBe("abc123xyz789");
  });

  it("publishes related links only when each target is already public", async () => {
    const relatedRecipe = makeStoredPublishedRecipe({
      id: "b4e9c3d2-1234-5678-9abc-def012345678",
      title: "Tomato Soup",
    });
    const repository = new InMemoryPublishedRecipeRepository([relatedRecipe]);
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      relatedRecipes: [{
        title: "Caller supplied title",
        url: relatedRecipe.canonicalUrl,
      }],
    }));

    expect(result.status).toBe("published");
    if (result.status !== "published") {
      return;
    }
    expect(result.recipe.relatedRecipes).toEqual([
      { title: relatedRecipe.title, url: relatedRecipe.canonicalUrl },
    ]);
  });

  it("omits an unpublished target without blocking the main recipe", async () => {
    const repository = new InMemoryPublishedRecipeRepository();
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      relatedRecipes: [{
        title: "Private recipe",
        url: "https://recipes.lemonnutrition.eu/recipes/not-published-aabbccdd",
      }],
    }));

    expect(result.status).toBe("published");
    if (result.status !== "published") {
      return;
    }
    expect(result.recipe.relatedRecipes).toEqual([]);
    await expect(repository.listAll()).resolves.toHaveLength(1);
  });

  it("rejects a self-reference", async () => {
    const existingRecipe = makeStoredPublishedRecipe();
    const repository = new InMemoryPublishedRecipeRepository([existingRecipe]);
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand({
      relatedRecipes: [{ title: existingRecipe.title, url: existingRecipe.canonicalUrl }],
    }));

    expect(result).toEqual({ status: "invalid_related_recipe" });
    await expect(repository.listAll()).resolves.toEqual([existingRecipe]);
  });

  it("preserves existing related links when an older client omits the optional field", async () => {
    const relatedRecipe = makeStoredPublishedRecipe({
      id: "b4e9c3d2-1234-5678-9abc-def012345678",
      title: "Tomato Soup",
    });
    const existingRecipe = makeStoredPublishedRecipe({
      relatedRecipes: [{ title: relatedRecipe.title, url: relatedRecipe.canonicalUrl }],
    });
    const repository = new InMemoryPublishedRecipeRepository([existingRecipe, relatedRecipe]);
    const useCase = createPublishRecipeUseCase({
      repository,
      clock: fixedClock,
      publishingPolicy: fixedPublishingPolicy,
    });

    const result = await useCase.execute(makePublishRecipeCommand());

    expect(result.status).toBe("published");
    if (result.status !== "published") {
      return;
    }
    expect(result.recipe.relatedRecipes).toEqual(existingRecipe.relatedRecipes);
  });
});
