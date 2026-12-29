import type { Clock, PublishedRecipeRepository, RecipePublishingPolicy } from "../domain/ports.ts";
import {
  canonicalRelatedRecipeSlug,
  MAX_RELATED_RECIPE_COUNT,
  type PublishRecipeCommand,
  type RelatedRecipeReference,
  type StoredPublishedRecipe,
} from "../domain/public-recipe.ts";
import { toStoredPublishedRecipe } from "../domain/public-recipe.ts";
import { calculateNutritionFromIngredients } from "../domain/nutrition-calculator.ts";

export interface PublishRecipeUseCase {
  execute(command: PublishRecipeCommand): Promise<PublishRecipeResult>;
}

export type PublishRecipeResult =
  | { readonly status: "published"; readonly created: boolean; readonly recipe: StoredPublishedRecipe }
  | { readonly status: "forbidden"; readonly existingRecipe: StoredPublishedRecipe }
  | { readonly status: "invalid_related_recipe" };

interface PublishRecipeDependencies {
  readonly repository: PublishedRecipeRepository;
  readonly clock: Clock;
  readonly publishingPolicy: RecipePublishingPolicy;
}

export function createPublishRecipeUseCase(
  dependencies: PublishRecipeDependencies,
): PublishRecipeUseCase {
  const { repository, clock, publishingPolicy } = dependencies;

  return {
    async execute(command) {
      const existingRecipe = await repository.getById(command.id);
      if (existingRecipe && existingRecipe.authorId !== command.authorId) {
        return {
          status: "forbidden",
          existingRecipe,
        };
      }

      const slug = publishingPolicy.createSlug(command.title, command.id);
      let relatedRecipes = existingRecipe?.relatedRecipes;
      if (command.relatedRecipes !== undefined) {
        if (command.relatedRecipes.length > MAX_RELATED_RECIPE_COUNT) {
          return { status: "invalid_related_recipe" };
        }
        const resolved: RelatedRecipeReference[] = [];
        for (const reference of command.relatedRecipes) {
          const relatedSlug = canonicalRelatedRecipeSlug(reference.url);
          if (!relatedSlug || relatedSlug === slug) {
            return { status: "invalid_related_recipe" };
          }

          const relatedRecipe = await repository.getBySlug(relatedSlug);
          if (relatedRecipe?.id === command.id) {
            return { status: "invalid_related_recipe" };
          }
          if (!relatedRecipe || relatedRecipe.canonicalUrl !== reference.url) {
            // Stale references must not prevent the main recipe from publishing.
            continue;
          }

          // Use the published recipe's public title and canonical URL, never caller IDs.
          resolved.push({ title: relatedRecipe.title, url: relatedRecipe.canonicalUrl });
        }
        relatedRecipes = resolved;
      }

      // Calculate nutrition from ingredients if not provided
      let commandWithNutrition = command;
      if (!command.nutrition) {
        const allIngredients = [...command.ingredients, ...(command.optionalIngredients ?? [])];
        const calculatedNutrition = calculateNutritionFromIngredients(allIngredients);
        commandWithNutrition = {
          ...command,
          nutrition: calculatedNutrition,
          relatedRecipes,
        };
      } else {
        commandWithNutrition = { ...command, relatedRecipes };
      }

      const recipe = toStoredPublishedRecipe(commandWithNutrition, {
        slug,
        canonicalUrl: publishingPolicy.buildCanonicalUrl(slug),
        publishedAt: clock.now().toISOString(),
      });

      await repository.save(recipe);

      return {
        status: "published",
        created: existingRecipe === undefined,
        recipe,
      };
    },
  };
}
