/*
 * What the catalogue asks for and what it gets back, without any HTML (01_DESIGN.md §10).
 * Shared by the 2D catalogue (catalogue.js) and the 3D aisle (js/street3d-aisle.js), so that both
 * search, filter, sort and turn pages in exactly the same way (the address of the request is
 * RecsysLogic.catalogueUrl, the rows RecsysLogic.toMovieRows, the paging RecsysLogic.pageInfo).
 *
 *   const query = DiscoCatalogueQuery.create({
 *     logic,            RecsysLogic
 *     fetchJson(path),  Promise of the answer of GET /movies?... (rejects when the shop is closed)
 *     onLoading(on),    onResult(result), onEmpty({ hint }), onError(error)
 *     onChange(state),  the choices changed (the sign and the inputs follow them)
 *     delay,            ms after the last key before searching (default RecsysLogic.SEARCH_DELAY_MS)
 *   })
 *   query.state                  { page, genres, search, director, decade, order }
 *   query.setSearch(text) / setDirector(text)   after `delay` ms, only if the text changed; page 1
 *   query.setDecade(value) / setOrder(value)    at once; page 1
 *   query.toggleGenre(genre) / clearGenres()    at once; page 1
 *   query.goToPage(n)            at once
 *   query.load()                 asks again with the same choices
 *   query.title()                "The whole shop", "Aisle · Sci-Fi", "Aisle · Sci-Fi +2"
 *   query.dispose()              stops the timers; late answers are ignored
 *
 * onResult gets { data, rows, movies, info, summary }: rows are the lines of the page
 * (toMovieRows), movies the films as the DVD case wants them, info { page, totalPages,
 * hasPrevious, hasNext, text, total, pageSize }. Only the answer of the LAST request is used.
 *
 * Works in the browser as window.DiscoCatalogueQuery and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  function create(options) {
    const o = options || {};
    const L = o.logic;
    const noop = () => {};
    const fire = (name) => (typeof o[name] === "function" ? o[name] : noop);
    const delay = Number.isFinite(o.delay) ? o.delay : L.SEARCH_DELAY_MS;
    const state = { page: 1, genres: [], search: "", director: "", decade: "", order: "most_rated" };
    let last = 0;
    let searchTimer = null;
    let directorTimer = null;
    let disposed = false;

    /** A film of GET /movies as the DVD case wants it (the API fields, cleaned). */
    const toFilm = (movie) => Object.assign({}, movie, L.toBoxMovie(movie));

    async function load() {
      const request = ++last;
      fire("onLoading")(true);
      try {
        const data = await o.fetchJson(L.catalogueUrl(state));
        if (disposed || request !== last) return; // the user chose something else meanwhile
        const rows = L.toMovieRows(data);
        if (rows.length === 0) {
          fire("onEmpty")({ hint: L.noMoviesMessage(state), info: Object.assign(L.pageInfo(data), { total: data && data.total, pageSize: data && data.page_size }) });
          return;
        }
        fire("onResult")({
          data,
          rows,
          movies: data.movies.map(toFilm),
          info: Object.assign(L.pageInfo(data), { total: data.total, pageSize: data.page_size }),
          summary: L.catalogueSummary(data, rows.length),
        });
      } catch (error) {
        if (disposed || request !== last) return;
        fire("onError")(error);
      } finally {
        if (!disposed && request === last) fire("onLoading")(false);
      }
    }

    function changed() {
      fire("onChange")(state);
    }

    function restart(change) {
      Object.assign(state, change, { page: 1 });
      changed();
      return load();
    }

    function setSearch(text) {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const clean = L.cleanSearch(text);
        if (clean !== state.search) restart({ search: clean });
      }, delay);
    }

    function setDirector(text) {
      clearTimeout(directorTimer);
      directorTimer = setTimeout(() => {
        const clean = L.cleanSearch(text);
        if (clean !== state.director) restart({ director: clean });
      }, delay);
    }

    return {
      state,
      load,
      setSearch,
      setDirector,
      setDecade: (value) => restart({ decade: String(value || "") }),
      setOrder: (value) => restart({ order: String(value || "most_rated") }),
      toggleGenre: (genre) => restart({ genres: L.toggleGenre(state.genres, genre) }),
      clearGenres: () => restart({ genres: [] }),
      goToPage(page) {
        state.page = Math.max(1, Math.floor(Number(page) || 1));
        changed();
        return load();
      },
      title: () => L.aisleTitle(state.genres),
      dispose() {
        disposed = true;
        clearTimeout(searchTimer);
        clearTimeout(directorTimer);
      },
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoCatalogueQuery = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
