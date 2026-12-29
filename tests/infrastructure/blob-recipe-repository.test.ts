import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeStoredPublishedRecipe } from "../support/published-recipe-fixtures.ts";

const { putMock, getMock, delMock } = vi.hoisted(() => ({
  putMock: vi.fn(),
  getMock: vi.fn(),
  delMock: vi.fn(),
}));

vi.mock("@vercel/blob", () => ({
  put: putMock,
  get: getMock,
  del: delMock,
}));

describe("BlobRecipeRepository", () => {
  beforeEach(() => {
    putMock.mockReset();
    getMock.mockReset();
    delMock.mockReset();
  });

  it("creates a missing slug index without allowing a concurrent create to be overwritten", async () => {
    const recipe = makeStoredPublishedRecipe();
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();

    putMock.mockResolvedValue({ url: "https://blob.example/recipes/a3f8b2c1.json" });
    getMock.mockResolvedValue(null);

    await repository.save(recipe);

    expect(putMock).toHaveBeenNthCalledWith(
      1,
      `recipes/${recipe.id}.json`,
      JSON.stringify(recipe),
      expect.objectContaining({
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
      }),
    );
    expect(putMock).toHaveBeenNthCalledWith(
      2,
      "recipes/_index.json",
      JSON.stringify({ [recipe.slug]: recipe.id }),
      expect.objectContaining({
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: false,
      }),
    );
  });

  it("uses the ETag from the index body read for a conditional update", async () => {
    const recipe = makeStoredPublishedRecipe();
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();
    const index = { "old-recipe": "old-id" };

    getMock.mockResolvedValue({
      statusCode: 200,
      stream: new Response(JSON.stringify(index)).body,
      blob: { etag: "index-etag-1" },
    });
    putMock.mockResolvedValue({ url: "https://blob.example/recipes/a3f8b2c1.json" });

    await repository.save(recipe);

    expect(putMock).toHaveBeenNthCalledWith(
      2,
      "recipes/_index.json",
      JSON.stringify({ ...index, [recipe.slug]: recipe.id }),
      expect.objectContaining({
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        ifMatch: "index-etag-1",
      }),
    );
  });

  it("does not write a recipe or empty index when the index read fails", async () => {
    const recipe = makeStoredPublishedRecipe();
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();
    const outage = new Error("Blob service unavailable");
    getMock.mockRejectedValue(outage);

    await expect(repository.save(recipe)).rejects.toBe(outage);
    expect(putMock).not.toHaveBeenCalled();
  });

  it("rejects a corrupt index without replacing it", async () => {
    const recipe = makeStoredPublishedRecipe();
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();
    getMock.mockResolvedValue({
      statusCode: 200,
      stream: new Response("not json").body,
      blob: { etag: "corrupt-index-etag" },
    });

    await expect(repository.save(recipe)).rejects.toThrow();
    expect(putMock).not.toHaveBeenCalled();
  });

  it("surfaces delete failures instead of reporting the recipe as missing", async () => {
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();
    const outage = new Error("Blob service unavailable");
    getMock.mockRejectedValue(outage);

    await expect(repository.delete("recipe-id")).rejects.toBe(outage);
  });

  it("returns undefined for a missing recipe but propagates a read outage", async () => {
    const { BlobRecipeRepository } = await import("../../src/infrastructure/blob-recipe-repository.ts");
    const repository = new BlobRecipeRepository();
    getMock.mockResolvedValueOnce(null);
    await expect(repository.getById("missing-recipe")).resolves.toBeUndefined();

    const outage = new Error("Blob service unavailable");
    getMock.mockRejectedValueOnce(outage);
    await expect(repository.getById("recipe-id")).rejects.toBe(outage);
  });
});
