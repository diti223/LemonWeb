import { del, get, put } from "@vercel/blob";
import type { PublishedRecipeRepository } from "../domain/ports.ts";
import type { StoredPublishedRecipe } from "../domain/public-recipe.ts";

interface RecipeIndex {
  [slug: string]: string;
}

const INDEX_KEY = "recipes/_index.json";
const recipeKey = (id: string) => `recipes/${id}.json`;

interface ReadRecipeIndex {
  index: RecipeIndex;
  etag?: string;
}

export class BlobRecipeRepository implements PublishedRecipeRepository {
  private async readIndex(): Promise<ReadRecipeIndex> {
    const result = await get(INDEX_KEY, { access: "public", useCache: false });
    if (result === null) {
      return { index: {} };
    }

    if (result.statusCode !== 200) {
      throw new Error("Unexpected conditional response while reading recipe index");
    }
    if (!result.blob.etag) {
      throw new Error("Recipe index is missing an ETag");
    }

    const index: unknown = JSON.parse(await new Response(result.stream).text());
    if (
      typeof index !== "object" ||
      index === null ||
      Array.isArray(index) ||
      Object.entries(index).some(
        ([slug, id]) => slug.length === 0 || typeof id !== "string" || id.length === 0,
      )
    ) {
      throw new Error("Recipe index has an invalid shape");
    }

    return { index: index as RecipeIndex, etag: result.blob.etag };
  }

  private async writeIndex(index: RecipeIndex, etag?: string): Promise<void> {
    await put(INDEX_KEY, JSON.stringify(index), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: etag !== undefined,
      ...(etag === undefined ? {} : { ifMatch: etag }),
    });
  }

  async getBySlug(slug: string): Promise<StoredPublishedRecipe | undefined> {
    const { index } = await this.readIndex();
    const id = index[slug];
    return id ? this.getById(id) : undefined;
  }

  async getById(id: string): Promise<StoredPublishedRecipe | undefined> {
    const result = await get(recipeKey(id), { access: "public", useCache: false });
    if (result === null) {
      return undefined;
    }

    if (result.statusCode !== 200) {
      throw new Error("Unexpected conditional response while reading recipe");
    }

    const data: unknown = JSON.parse(await new Response(result.stream).text());
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new Error("Published recipe has an invalid shape");
    }

    const recipe = data as Record<string, unknown>;
    // Ensure optionalIngredients exists (for recipes stored before this field was added)
    if (!Array.isArray(recipe.optionalIngredients)) {
      recipe.optionalIngredients = [];
    }
    return recipe as unknown as StoredPublishedRecipe;
  }

  async listAll(): Promise<StoredPublishedRecipe[]> {
    const { index } = await this.readIndex();
    const recipes = await Promise.all(Object.values(index).map((id) => this.getById(id)));
    return recipes.filter((recipe): recipe is StoredPublishedRecipe => recipe !== undefined);
  }

  async save(recipe: StoredPublishedRecipe): Promise<void> {
    const { index, etag } = await this.readIndex();
    await put(recipeKey(recipe.id), JSON.stringify(recipe), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
    });

    for (const [existingSlug, existingId] of Object.entries(index)) {
      if (existingId === recipe.id) {
        delete index[existingSlug];
      }
    }

    index[recipe.slug] = recipe.id;
    await this.writeIndex(index, etag);
  }

  async delete(id: string): Promise<boolean> {
    const { index, etag } = await this.readIndex();
    let found = false;
    for (const [slug, indexedId] of Object.entries(index)) {
      if (indexedId === id) {
        delete index[slug];
        found = true;
      }
    }

    if (!found) {
      return false;
    }

    await this.writeIndex(index, etag);
    await del(recipeKey(id));
    return true;
  }
}
