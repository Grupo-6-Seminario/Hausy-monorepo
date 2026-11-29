# Feature map

One file per feature a user sees. Each one names what the user sees, the source behind it, and a route to drive on the seeded stack. When a change touches a feature, drive that feature's route. When you add a feature, add its file and a row here.

| Feature | File | Who |
| --- | --- | --- |
| Search conversation and results | [search.md](search.md) | Searcher |
| Clarification of an unresolved condition | [clarification.md](clarification.md) | Searcher |
| Qualification and eligibility | [eligibility.md](eligibility.md) | Searcher |
| Publication link ("Ver aviso", "Ver en Zonaprop") | [contact.md](contact.md) | Searcher, realtor |
| Consulta to an agency | [inquiry.md](inquiry.md) | Searcher, realtor |
| Accounts | [accounts.md](accounts.md) | Searcher, realtor |
| Realtor catalog | [realtor-catalog.md](realtor-catalog.md) | Realtor |
| Theme and brand | [theme-and-brand.md](theme-and-brand.md) | Everyone |

The seeded fixture has seven listings in Palermo and three in Monserrat. All three in Monserrat ask for a seguro de caución. Every whole-stack run adds the inquiry journey's "Consulta <run> …" listings to Palermo until the next `up` recreates the database. The fake model plans only "Busco alquiler en Palermo", "Busco alquiler en Palermo con amenities", "Busco alquiler en Palermo y tengo seguro de caución" and "Busco alquiler en Monserrat".
