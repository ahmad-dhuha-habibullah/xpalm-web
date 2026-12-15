using Oxygen, HTTP, JSON3, YAML, CSV, DataFrames, Dates, PlantMeteo, XPalm, Statistics, Random

const DEFAULT_PARAM_PATH = joinpath(dirname(dirname(pathof(XPalm))), "examples/xpalm_parameters.yml")
const DEFAULT_METEO_PATH = joinpath(dirname(dirname(pathof(XPalm))), "0-data/meteo.csv")
const DATA_DIR = joinpath(@__DIR__, "data")
const DB_PATH = joinpath(DATA_DIR, "workstation_db.json")
const DB_LOCK = ReentrantLock()

mkpath(DATA_DIR)

gen_id() = string(rand(UInt128), base=16)
sanitize_val(v) = (ismissing(v) || (v isa AbstractFloat && !isfinite(v))) ? nothing : v
to_float(x) = (x === nothing || ismissing(x) || x == "") ? NaN : Float64(x isa Number ? x : parse(Float64, string(x)))

function read_body(req::HTTP.Request)
    b = req.body
    b isa AbstractString && return String(b)
    b isa AbstractVector{UInt8} && return String(b)
    hasproperty(b, :bytes) && return String(getproperty(b, :bytes))
    return Oxygen.text(req)
end

function extract_yaml_comments(filepath::AbstractString)
    docs = Dict{String,String}()
    isfile(filepath) || return docs

    stack = Tuple{Int,String}[]
    pending = String[]

    for raw_line in eachline(filepath)
        stripped = strip(raw_line)
        if isempty(stripped)
            empty!(pending)
            continue
        end
        if startswith(stripped, "#")
            comment_txt = strip(replace(stripped, r"^#+\s*" => ""))
            !isempty(comment_txt) && push!(pending, comment_txt)
            continue
        end

        m = match(r"^(\s*)([^:#\s][^:#]*?)\s*:\s*(.*)$", raw_line)
        if m !== nothing
            indent = length(m.captures[1])
            key = strip(m.captures[2])
            rest = m.captures[3]

            while !isempty(stack) && last(stack)[1] >= indent
                pop!(stack)
            end
            push!(stack, (indent, key))

            inline_comment = ""
            cm = match(r"(?:^|\s+)#\s*(.+)$", rest)
            if cm !== nothing
                inline_comment = strip(cm.captures[1])
            end

            parts = String[]
            !isempty(pending) && append!(parts, pending)
            !isempty(inline_comment) && push!(parts, inline_comment)

            if !isempty(parts)
                full_key = join([k for (_, k) in stack], ".")
                docs[full_key] = join(parts, " ")
            end
            empty!(pending)
        else
            empty!(pending)
        end
    end
    return docs
end

function find_param_val(d::AbstractDict, target_key::String, default_val)
    for (k, v) in d
        string(k) == target_key && return v
        if v isa AbstractDict
            found = find_param_val(v, target_key, nothing)
            found !== nothing && return found
        end
    end
    return default_val
end

function set_nested_param!(d::AbstractDict, dot_path::AbstractString, val)
    parts = split(dot_path, ".")
    cur = d
    for i in 1:(length(parts)-1)
        k = String(parts[i])
        if !haskey(cur, k) || !(cur[k] isa AbstractDict)
            cur[k] = Dict{String,Any}()
        end
        cur = cur[k]
    end
    last_k = String(parts[end])
    old_v = get(cur, last_k, nothing)
    if last_k in ("LATITUDE", "ALTITUDE") && val isa Number
        cur[last_k] = Float64(val)
    elseif old_v isa Int64 && val isa Number
        cur[last_k] = isinteger(val) ? Int64(val) : Float64(val)
    elseif old_v isa Float64 && val isa Number
        cur[last_k] = Float64(val)
    else
        cur[last_k] = val
    end
end

function coerce_params(incoming::AbstractDict, template::AbstractDict)
    out = Dict{String,Any}()
    for (k, v) in incoming
        key = string(k)
        if key in ("LATITUDE", "ALTITUDE") && v isa Number
            out[key] = Float64(v)
        elseif haskey(template, key)
            out[key] = coerce_params(v, template[key])
        else
            out[key] = v isa AbstractDict ? coerce_params(v, Dict{String,Any}()) : v
        end
    end
    return out
end

coerce_params(v::Number, ::Float64) = Float64(v)
coerce_params(v::Number, ::Int64) = isinteger(v) ? Int64(v) : Float64(v)
coerce_params(v::AbstractVector, tmpl::AbstractVector) = isempty(tmpl) ? collect(v) : [coerce_params(x, tmpl[min(i, length(tmpl))]) for (i, x) in enumerate(v)]
coerce_params(v, _) = v

function default_db()
    params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
    meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    dates = Date.(first.(string.(meteo_df.date), 10))
    d_min = string(minimum(dates))
    d_max = string(maximum(dates))
    lat = Float64(find_param_val(params, "LATITUDE", 0.5))
    alt = Float64(find_param_val(params, "ALTITUDE", 50.0))

    block_id = gen_id()
    now_str = Dates.format(now(), "yyyy-mm-dd HH:MM:SS")

    block = Dict{String,Any}(
        "id" => block_id,
        "estate" => "Reference Plantation",
        "division" => "Division I",
        "code" => "BLK-001",
        "name" => "Calibration Reference Block",
        "area_ha" => 35.0,
        "planting_date" => d_min,
        "sim_start" => d_min,
        "sim_end" => d_max,
        "cultivar" => "DxP Tenera",
        "density_palms_ha" => 136,
        "soil_type" => "Mineral Ultisol",
        "latitude" => lat,
        "longitude" => 101.45,
        "altitude" => alt,
        "notes" => "Default calibration site initialized from XPalm reference dataset.",
        "updated_at" => now_str
    )

    return Dict{String,Any}(
        "blocks" => Any[block],
        "versions" => Dict{String,Any}(block_id => Any[]),
        "observed" => Dict{String,Any}(block_id => Any[])
    )
end

function load_db()
    lock(DB_LOCK) do
        if !isfile(DB_PATH)
            db = default_db()
            open(DB_PATH, "w") do io
                JSON3.write(io, db)
            end
            return db
        end
        raw = read(DB_PATH, String)
        isempty(strip(raw)) && return default_db()
        db = JSON3.read(raw, Dict{String,Any})
        haskey(db, "observed") || (db["observed"] = Dict{String,Any}())
        haskey(db, "versions") || (db["versions"] = Dict{String,Any}())
        return db
    end
end

function save_db(db::AbstractDict)
    lock(DB_LOCK) do
        open(DB_PATH, "w") do io
            JSON3.write(io, db)
        end
    end
end

function prepare_meteo_df(weather_payload, sim_start_str::String="", sim_end_str::String="")
    if weather_payload === nothing || isempty(weather_payload)
        meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    else
        weather_rows = [Dict(Symbol(k) => v for (k, v) in pairs(r)) for r in weather_payload]
        meteo_df = DataFrame(weather_rows)
    end

    meteo_df.date = Date.(first.(string.(meteo_df.date), 10))
    sort!(meteo_df, :date)

    avail_min = minimum(meteo_df.date)
    avail_max = maximum(meteo_df.date)

    if !isempty(sim_start_str)
        d_start = Date(first(sim_start_str, 10))
        filter!(row -> row.date >= d_start, meteo_df)
    end
    if !isempty(sim_end_str)
        d_end = Date(first(sim_end_str, 10))
        filter!(row -> row.date <= d_end, meteo_df)
    end

    if nrow(meteo_df) == 0
        error("No weather records match simulation dates ($sim_start_str to $sim_end_str). Weather spans $avail_min to $avail_max. Click 'Fit Weather to Sim Dates' or fetch Open-Meteo data.")
    end

    for col in names(meteo_df)
        col in ("date", "timestep", "duration") && continue
        meteo_df[!, col] = to_float.(meteo_df[!, col])
    end
    meteo_df.duration .= Dates.Day(1)
    meteo_df.timestep .= 1:nrow(meteo_df)
    Weather(meteo_df)
    return meteo_df
end

function apply_climate_scenario(base_df::DataFrame, rain_mult::Float64, temp_delta::Float64)
    df = copy(base_df)
    for col in names(df)
        lc = lowercase(col)
        if (startswith(lc, "precip") || startswith(lc, "rain")) && rain_mult != 1.0
            df[!, col] = df[!, col] .* rain_mult
        elseif lc in ("tmin", "tmax", "t", "tmean", "t_min", "t_max", "t_mean") && temp_delta != 0.0
            df[!, col] = df[!, col] .+ temp_delta
        end
    end
    Weather(df)
    return df
end

function compute_kpis(results::Dict{String,Any})
    kpis = Dict{String,Any}()
    for (scale, rows) in results
        isempty(rows) && continue
        sample = rows[1]
        scale_kpis = Dict{String,Any}()
        for k in keys(sample)
            k in ("timestep", "node", "date") && continue
            vals = Float64[]
            for r in rows
                v = r[k]
                v isa Number && isfinite(v) && push!(vals, Float64(v))
            end
            isempty(vals) && continue
            scale_kpis[k] = Dict(
                "min" => minimum(vals),
                "mean" => sum(vals) / length(vals),
                "max" => maximum(vals),
                "sum" => sum(vals),
                "last" => last(vals)
            )
        end
        kpis[scale] = scale_kpis
    end
    return kpis
end

function run_xpalm_core(params::Dict{String,Any}, meteo_df::DataFrame, vars_dict::Dict{Symbol,Tuple})
    palm = XPalm.Palm(parameters=deepcopy(params))
    sim = xpalm(meteo_df, DataFrame; palm=palm, vars=vars_dict)

    date_lookup = select(meteo_df, [:timestep, :date])
    date_lookup.date = string.(date_lookup.date)

    results = Dict{String,Any}()
    for (scale_name, scale_df) in sim
        joined = leftjoin(scale_df, date_lookup, on=:timestep)
        sort!(joined, [:node, :timestep])
        results[string(scale_name)] = [
            Dict(string(k) => sanitize_val(v) for (k, v) in pairs(row))
            for row in eachrow(joined)
        ]
    end
    return results
end

function compute_skill_metrics(obs_vec::Vector{Float64}, pred_vec::Vector{Float64})
    n = length(obs_vec)
    n == 0 && return Dict("n" => 0, "rmse" => nothing, "nrmse" => nothing, "nse" => nothing, "kge" => nothing, "r2" => nothing, "bias" => nothing)
    err = pred_vec .- obs_vec
    rmse = sqrt(mean(err .^ 2))
    obs_mean = mean(obs_vec)
    obs_std = n > 1 ? std(obs_vec) : 0.0
    pred_std = n > 1 ? std(pred_vec) : 0.0
    nrmse = obs_mean != 0 ? (rmse / abs(obs_mean)) * 100.0 : nothing
    bias = mean(err)

    ss_res = sum(err .^ 2)
    ss_tot = sum((obs_vec .- obs_mean) .^ 2)
    nse = ss_tot > 0 ? 1.0 - (ss_res / ss_tot) : nothing

    r = (obs_std > 0 && pred_std > 0) ? cor(obs_vec, pred_vec) : 0.0
    r2 = r^2
    alpha = obs_std > 0 ? pred_std / obs_std : 1.0
    beta = obs_mean != 0 ? mean(pred_vec) / obs_mean : 1.0
    kge = 1.0 - sqrt((r - 1.0)^2 + (alpha - 1.0)^2 + (beta - 1.0)^2)

    return Dict(
        "n" => n,
        "rmse" => sanitize_val(rmse),
        "nrmse" => sanitize_val(nrmse),
        "nse" => sanitize_val(nse),
        "kge" => sanitize_val(kge),
        "r2" => sanitize_val(r2),
        "bias" => sanitize_val(bias)
    )
end

function fetch_open_meteo(lat::Float64, lon::Float64, start_date::String, end_date::String)
    today_d = Dates.today()
    d1 = Date(first(start_date, 10))
    d2 = Date(first(end_date, 10))
    d1 > d2 && error("Start date ($d1) must be on or before end date ($d2).")

    is_forecast = d2 > (today_d - Dates.Day(5))
    base_url = is_forecast ? "https://api.open-meteo.com/v1/forecast" : "https://archive-api.open-meteo.com/v1/archive"
    daily_vars = "temperature_2m_max,temperature_2m_min,temperature_2m_mean,relative_humidity_2m_max,relative_humidity_2m_min,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max,shortwave_radiation_sum"

    url = if is_forecast
        "$(base_url)?latitude=$(lat)&longitude=$(lon)&daily=$(daily_vars)&timezone=auto&forecast_days=16"
    else
        "$(base_url)?latitude=$(lat)&longitude=$(lon)&start_date=$(d1)&end_date=$(d2)&daily=$(daily_vars)&timezone=auto"
    end

    resp = HTTP.get(url; readtimeout=30)
    data = JSON3.read(String(resp.body))
    haskey(data, :daily) || error("Open-Meteo response missing daily data.")
    daily = data.daily
    times = string.(daily.time)
    n = length(times)

    tmpl_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    tmpl_cols = names(tmpl_df)

    get_vec(sym, fallback) = begin
        if haskey(daily, sym)
            arr = daily[sym]
            return [arr[i] === nothing ? fallback : Float64(arr[i]) for i in 1:n]
        else
            return fill(fallback, n)
        end
    end

    tmax = get_vec(:temperature_2m_max, 32.0)
    tmin = get_vec(:temperature_2m_min, 23.0)
    tmean = get_vec(:temperature_2m_mean, 27.5)
    rhmax = get_vec(:relative_humidity_2m_max, 92.0)
    rhmin = get_vec(:relative_humidity_2m_min, 65.0)
    rhmean = get_vec(:relative_humidity_2m_mean, 80.0)
    precip = get_vec(:precipitation_sum, 0.0)
    wind = get_vec(:wind_speed_10m_max, 2.0) ./ 3.6
    rad = get_vec(:shortwave_radiation_sum, 18.0)

    rows = Vector{Dict{String,Any}}(undef, n)
    for i in 1:n
        row = Dict{String,Any}()
        for col in tmpl_cols
            lc = lowercase(col)
            if lc == "date"
                row[col] = times[i]
            elseif lc in ("tmax", "t_max", "tasmax")
                row[col] = round(tmax[i], digits=2)
            elseif lc in ("tmin", "t_min", "tasmin")
                row[col] = round(tmin[i], digits=2)
            elseif lc in ("t", "tmean", "t_mean", "tas")
                row[col] = round(tmean[i], digits=2)
            elseif lc in ("rh_max", "rhmax", "hursmax")
                row[col] = round(rhmax[i], digits=1)
            elseif lc in ("rh_min", "rhmin", "hursmin")
                row[col] = round(rhmin[i], digits=1)
            elseif lc in ("rh", "rh_mean", "rhmean", "hurs")
                row[col] = round(rhmean[i], digits=1)
            elseif startswith(lc, "precip") || startswith(lc, "rain") || lc == "pr"
                row[col] = round(precip[i], digits=2)
            elseif startswith(lc, "wind") || lc == "ws"
                row[col] = round(wind[i], digits=2)
            elseif lc in ("rg", "ri", "rsds", "rad", "radiation", "solar_radiation")
                row[col] = round(rad[i], digits=2)
            else
                v0 = tmpl_df[1, col]
                row[col] = v0 isa Number ? Float64(v0) : string(v0)
            end
        end
        rows[i] = row
    end
    return rows, is_forecast ? "Open-Meteo 16-Day Forecast" : "Open-Meteo ERA5 Historical Archive"
end

function discover_variables()
    scene = xpalm_scene(XPalm.Palm())
    compiled = XPalm.PlantSimEngine.refresh_bindings!(scene)
    objects = Dict(obj.id.value => obj for obj in XPalm.PlantSimEngine.model_objects(scene))

    writer_counts = Dict{Tuple{Symbol,Symbol},Int}()
    for writer in XPalm.PlantSimEngine.Diagnostics.explain_writers(compiled)
        obj = objects[writer.object_id]
        val = getproperty(obj.status, writer.variable)
        val isa AbstractVector && continue
        key = (obj.scale, writer.variable)
        writer_counts[key] = get(writer_counts, key, 0) + 1
    end

    available = Dict{String,Vector{String}}()
    for ((scale, var), count) in writer_counts
        count == 1 || continue
        push!(get!(available, string(scale), String[]), string(var))
    end
    for vars in values(available)
        sort!(vars; by=lowercase)
    end
    return available
end

const CACHED_VARIABLES = discover_variables()
load_db()

function warmup_simulation()
    params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
    meteo_df = first(CSV.read(DEFAULT_METEO_PATH, DataFrame), 5)
    meteo_df.date = Date.(first.(string.(meteo_df.date), 10))
    for col in names(meteo_df)
        col in ("date", "timestep", "duration") && continue
        meteo_df[!, col] = to_float.(meteo_df[!, col])
    end
    meteo_df.duration .= Dates.Day(1)
    meteo_df.timestep .= 1:nrow(meteo_df)
    Weather(meteo_df)
    palm = XPalm.Palm(parameters=params)
    xpalm(meteo_df, DataFrame; palm=palm, vars=Dict(:Scene => (:lai,)))
    println("XPalm simulation engine compiled and ready (threads = ", Threads.nthreads(), ").")
    flush(stdout)
end

warmup_simulation()

@get "/" function()
    return file(joinpath(@__DIR__, "public", "index.html"))
end

@get "/api/defaults" function()
    params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
    param_docs = extract_yaml_comments(DEFAULT_PARAM_PATH)
    meteo_df = CSV.read(DEFAULT_METEO_PATH, DataFrame)
    meteo_df.date = string.(meteo_df.date)
    rows = [Dict(string(k) => sanitize_val(v) for (k, v) in pairs(row)) for row in eachrow(meteo_df)]
    return Dict(
        "parameters" => params,
        "parameter_docs" => param_docs,
        "weather" => rows,
        "threads" => Threads.nthreads()
    )
end

@get "/api/variables" function()
    return CACHED_VARIABLES
end

@get "/api/state" function()
    db = load_db()
    version_summaries = Dict{String,Any}()
    for (bid, vlist) in get(db, "versions", Dict{String,Any}())
        version_summaries[string(bid)] = [
            Dict(
                "id" => v["id"],
                "block_id" => get(v, "block_id", string(bid)),
                "version_tag" => v["version_tag"],
                "label" => v["label"],
                "notes" => get(v, "notes", ""),
                "created_at" => v["created_at"],
                "planting_date" => get(v, "planting_date", ""),
                "sim_start" => get(v, "sim_start", ""),
                "sim_end" => get(v, "sim_end", ""),
                "parameters" => get(v, "parameters", Dict()),
                "variables" => get(v, "variables", Dict()),
                "weather_summary" => get(v, "weather_summary", Dict()),
                "kpis" => get(v, "kpis", Dict())
            ) for v in vlist
        ]
    end
    return Dict(
        "blocks" => get(db, "blocks", Any[]),
        "versions" => version_summaries,
        "observed" => get(db, "observed", Dict{String,Any}())
    )
end

@post "/api/blocks" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        db = load_db()
        blocks = db["blocks"]
        now_str = Dates.format(now(), "yyyy-mm-dd HH:MM:SS")

        bid = get(payload, "id", "")
        if isempty(string(bid))
            bid = gen_id()
            payload["id"] = bid
            payload["updated_at"] = now_str
            push!(blocks, payload)
            db["versions"][bid] = Any[]
            db["observed"][bid] = Any[]
        else
            payload["updated_at"] = now_str
            idx = findfirst(b -> string(b["id"]) == string(bid), blocks)
            if idx !== nothing
                blocks[idx] = payload
            else
                push!(blocks, payload)
                haskey(db["versions"], string(bid)) || (db["versions"][string(bid)] = Any[])
                haskey(db["observed"], string(bid)) || (db["observed"][string(bid)] = Any[])
            end
        end

        save_db(db)
        return Dict("status" => "ok", "block" => payload)
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/blocks/delete" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["id"])
        db = load_db()
        filter!(b -> string(b["id"]) != bid, db["blocks"])
        delete!(db["versions"], bid)
        delete!(db["observed"], bid)
        if isempty(db["blocks"])
            db = default_db()
        end
        save_db(db)
        return Dict("status" => "ok")
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/observed" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        rows = get(payload, "rows", Any[])
        db = load_db()
        haskey(db, "observed") || (db["observed"] = Dict{String,Any}())
        db["observed"][bid] = rows
        save_db(db)
        return Dict("status" => "ok", "count" => length(rows))
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/weather/fetch" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req))
        lat = Float64(payload.latitude)
        lon = Float64(payload.longitude)
        s_date = string(payload.start_date)
        e_date = string(payload.end_date)
        rows, source_label = fetch_open_meteo(lat, lon, s_date, e_date)
        return Dict("status" => "ok", "weather" => rows, "source" => source_label, "count" => length(rows))
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/versions" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        db = load_db()
        haskey(db["versions"], bid) || (db["versions"][bid] = Any[])

        vid = gen_id()
        snapshot = Dict{String,Any}(
            "id" => vid,
            "block_id" => bid,
            "version_tag" => get(payload, "version_tag", "v1.0"),
            "label" => get(payload, "label", "Snapshot"),
            "notes" => get(payload, "notes", ""),
            "created_at" => Dates.format(now(), "yyyy-mm-dd HH:MM:SS"),
            "planting_date" => get(payload, "planting_date", ""),
            "sim_start" => get(payload, "sim_start", ""),
            "sim_end" => get(payload, "sim_end", ""),
            "parameters" => get(payload, "parameters", Dict()),
            "variables" => get(payload, "variables", Dict()),
            "weather" => get(payload, "weather", Any[]),
            "weather_summary" => get(payload, "weather_summary", Dict()),
            "kpis" => get(payload, "kpis", Dict()),
            "results" => get(payload, "results", Dict())
        )

        pushfirst!(db["versions"][bid], snapshot)
        if length(db["versions"][bid]) > 30
            resize!(db["versions"][bid], 30)
        end
        save_db(db)

        return Dict("status" => "ok", "id" => vid)
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/versions/get" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        vid = string(payload["id"])
        db = load_db()
        vlist = get(db["versions"], bid, Any[])
        idx = findfirst(v -> string(v["id"]) == vid, vlist)
        idx === nothing && error("Version snapshot not found.")
        return Dict("status" => "ok", "version" => vlist[idx])
    catch err
        return HTTP.Response(404, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/versions/delete" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req), Dict{String,Any})
        bid = string(payload["block_id"])
        vid = string(payload["id"])
        db = load_db()
        if haskey(db["versions"], bid)
            filter!(v -> string(v["id"]) != vid, db["versions"][bid])
            save_db(db)
        end
        return Dict("status" => "ok")
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

@post "/api/simulate" function(req::HTTP.Request)
    try
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        vars_dict = Dict{Symbol,Tuple}()
        for (scale_key, var_list) in pairs(payload.variables)
            isempty(var_list) && continue
            vars_dict[Symbol(scale_key)] = Tuple(Symbol.(var_list))
        end

        results = run_xpalm_core(params, meteo_df, vars_dict)
        kpis = compute_kpis(results)
        weather_summary = Dict(
            "rows" => nrow(meteo_df),
            "start_date" => string(minimum(meteo_df.date)),
            "end_date" => string(maximum(meteo_df.date))
        )

        return Dict(
            "status" => "ok",
            "results" => results,
            "kpis" => kpis,
            "weather_summary" => weather_summary
        )
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

# =========================================================================
# 1. MULTI-THREADED G x E x M FACTORIAL SWEEP ENGINE
# =========================================================================
@post "/api/factorial" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        base_meteo = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        target_scale = string(payload.target_scale)
        target_var = string(payload.target_variable)
        vars_dict = Dict{Symbol,Tuple}(
            Symbol(target_scale) => (Symbol(target_var),),
            :Scene => (:lai,),
            :Plant => (:biomass_bunch_harvested, :leaf_area),
            :Soil => (:ftsw,)
        )
        # Merge target_var cleanly without duplicates
        existing = collect(get(vars_dict, Symbol(target_scale), ()))
        Symbol(target_var) in existing || push!(existing, Symbol(target_var))
        vars_dict[Symbol(target_scale)] = Tuple(existing)

        # Build parameter factor combinations
        axes = payload.axes
        param_combos = [Dict{String,Any}()]
        for ax in axes
            path = string(ax.path)
            vals = collect(ax.values)
            isempty(vals) && continue
            next_combos = Dict{String,Any}[]
            for combo in param_combos, v in vals
                c = copy(combo)
                c[path] = v
                push!(next_combos, c)
            end
            param_combos = next_combos
        end

        climates = collect(payload.climates)
        if isempty(climates)
            climates = [Dict("name" => "Baseline", "rain_mult" => 1.0, "temp_delta" => 0.0)]
        end

        treatments = Tuple{Int,Dict{String,Any},Any}[]
        tid = 1
        for p_combo in param_combos, clim in climates
            push!(treatments, (tid, p_combo, clim))
            tid += 1
        end

        length(treatments) > 120 && error("Factorial grid has $(length(treatments)) combinations (max 120 per batch).")

        # Precompute climate DataFrames
        climate_dfs = Dict{String,DataFrame}()
        for clim in climates
            cname = string(clim.name)
            climate_dfs[cname] = apply_climate_scenario(base_meteo, Float64(clim.rain_mult), Float64(clim.temp_delta))
        end

        n_treat = length(treatments)
        matrix_rows = Vector{Dict{String,Any}}(undef, n_treat)
        series_list = Vector{Dict{String,Any}}(undef, n_treat)

        Threads.@threads for idx in 1:n_treat
            (id_num, p_combo, clim) = treatments[idx]
            p_run = deepcopy(base_params)
            for (dot_p, val) in p_combo
                set_nested_param!(p_run, dot_p, val)
            end
            cname = string(clim.name)
            m_df = climate_dfs[cname]

            res = run_xpalm_core(p_run, m_df, vars_dict)
            kpis = compute_kpis(res)

            # Extract daily series (node-averaged if multi-node)
            s_rows = get(res, target_scale, Any[])
            by_date = Dict{String,Vector{Float64}}()
            for r in s_rows
                v = get(r, target_var, nothing)
                v isa Number && isfinite(v) || continue
                push!(get!(by_date, string(r["date"]), Float64[]), Float64(v))
            end
            sorted_d = sort!(collect(keys(by_date)))
            pts = [[d, sanitize_val(mean(by_date[d]))] for d in sorted_d]

            p_label = isempty(p_combo) ? "Default" : join(["$(split(k, '.')[end])=$(v)" for (k, v) in p_combo], ", ")
            full_label = "T$(id_num): $(p_label) | $(cname)"

            row_out = Dict{String,Any}(
                "treatment" => "T$(id_num)",
                "climate" => cname,
                "label" => full_label,
                "target_mean" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "mean", nothing),
                "target_max" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "max", nothing),
                "target_last" => get(get(get(kpis, target_scale, Dict()), target_var, Dict()), "last", nothing),
                "max_lai" => get(get(get(kpis, "Scene", Dict()), "lai", Dict()), "max", nothing),
                "final_bunch" => get(get(get(kpis, "Plant", Dict()), "biomass_bunch_harvested", Dict()), "last", nothing),
                "min_ftsw" => get(get(get(kpis, "Soil", Dict()), "ftsw", Dict()), "min", nothing)
            )
            for (dot_p, val) in p_combo
                row_out[split(dot_p, ".")[end]] = val
            end

            matrix_rows[idx] = row_out
            series_list[idx] = Dict("name" => full_label, "data" => pts)
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "threads_used" => Threads.nthreads(),
            "matrix" => matrix_rows,
            "series" => series_list
        )
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

# =========================================================================
# 2. PARALLEL DIFFERENTIAL EVOLUTION AUTO-CALIBRATOR
# =========================================================================
@post "/api/calibrate" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        target_scale = string(payload.target_scale)
        target_var = string(payload.target_variable)
        objective = haskey(payload, :objective) ? string(payload.objective) : "rmse"
        pop_size = clamp(Int(get(payload, :pop_size, 12)), 6, 30)
        generations = clamp(Int(get(payload, :generations, 8)), 2, 25)

        specs = collect(payload.param_specs)
        isempty(specs) && error("Select at least 1 parameter with [min, max] bounds to calibrate.")
        dim = length(specs)
        paths = [string(s.path) for s in specs]
        lb = [Float64(s.min) for s in specs]
        ub = [Float64(s.max) for s in specs]

        obs_rows = collect(payload.observed)
        obs_by_date = Dict{String,Float64}()
        for r in obs_rows
            string(r.scale) == target_scale && string(r.variable) == target_var || continue
            v = to_float(r.value)
            isfinite(v) && (obs_by_date[first(string(r.date), 10)] = v)
        end
        length(obs_by_date) < 2 && error("Need at least 2 observed points matching $(target_scale).$(target_var).")

        vars_dict = Dict{Symbol,Tuple}(Symbol(target_scale) => (Symbol(target_var),))

        function eval_candidate(vec::Vector{Float64})
            p_try = deepcopy(base_params)
            for j in 1:dim
                set_nested_param!(p_try, paths[j], vec[j])
            end
            res = run_xpalm_core(p_try, meteo_df, vars_dict)
            s_rows = get(res, target_scale, Any[])
            pred_map = Dict{String,Vector{Float64}}()
            for r in s_rows
                d = string(r["date"])
                haskey(obs_by_date, d) || continue
                v = get(r, target_var, nothing)
                v isa Number && isfinite(v) && push!(get!(pred_map, d, Float64[]), Float64(v))
            end

            obs_v = Float64[]
            pred_v = Float64[]
            for (d, ov) in obs_by_date
                if haskey(pred_map, d) && !isempty(pred_map[d])
                    push!(obs_v, ov)
                    push!(pred_v, mean(pred_map[d]))
                end
            end
            length(obs_v) < 2 && return (1e9, Dict{String,Any}())
            m = compute_skill_metrics(obs_v, pred_v)
            loss = if objective == "nse" && m["nse"] !== nothing
                1.0 - Float64(m["nse"])
            elseif objective == "kge" && m["kge"] !== nothing
                1.0 - Float64(m["kge"])
            else
                Float64(m["rmse"])
            end
            return (isfinite(loss) ? loss : 1e9, m)
        end

        # Baseline skill before optimization
        init_vec = [Float64(find_param_val(base_params, split(p, ".")[end], (lb[i] + ub[i]) / 2)) for (i, p) in enumerate(paths)]
        init_vec = clamp.(init_vec, lb, ub)
        (init_loss, init_metrics) = eval_candidate(init_vec)

        rng = MersenneTwister(42)
        pop = [lb .+ rand(rng, dim) .* (ub .- lb) for _ in 1:pop_size]
        pop[1] = copy(init_vec)

        losses = fill(1e9, pop_size)
        metrics_pop = Vector{Dict{String,Any}}(undef, pop_size)

        Threads.@threads for i in 1:pop_size
            (l, m) = eval_candidate(pop[i])
            losses[i] = l
            metrics_pop[i] = m
        end

        history = Dict{String,Any}[]
        best_idx = argmin(losses)
        push!(history, Dict("gen" => 0, "loss" => sanitize_val(losses[best_idx]), "metrics" => metrics_pop[best_idx]))

        F_mut = 0.7
        CR = 0.85
        for g in 1:generations
            trials = Vector{Vector{Float64}}(undef, pop_size)
            for i in 1:pop_size
                idxs = filter(x -> x != i, 1:pop_size)
                r1, r2, r3 = idxs[randperm(rng, length(idxs))[1:3]]
                j_rand = rand(rng, 1:dim)
                trial = copy(pop[i])
                for j in 1:dim
                    if rand(rng) < CR || j == j_rand
                        v_mut = pop[r1][j] + F_mut * (pop[r2][j] - pop[r3][j])
                        trial[j] = clamp(v_mut, lb[j], ub[j])
                    end
                end
                trials[i] = trial
            end

            trial_losses = fill(1e9, pop_size)
            trial_metrics = Vector{Dict{String,Any}}(undef, pop_size)
            Threads.@threads for i in 1:pop_size
                (l, m) = eval_candidate(trials[i])
                trial_losses[i] = l
                trial_metrics[i] = m
            end

            for i in 1:pop_size
                if trial_losses[i] <= losses[i]
                    pop[i] = trials[i]
                    losses[i] = trial_losses[i]
                    metrics_pop[i] = trial_metrics[i]
                end
            end

            best_idx = argmin(losses)
            push!(history, Dict("gen" => g, "loss" => sanitize_val(losses[best_idx]), "metrics" => metrics_pop[best_idx]))
        end

        best_idx = argmin(losses)
        best_vec = pop[best_idx]
        best_params = deepcopy(base_params)
        fitted_summary = Dict{String,Any}[]
        for j in 1:dim
            val_rounded = round(best_vec[j], sigdigits=5)
            set_nested_param!(best_params, paths[j], val_rounded)
            push!(fitted_summary, Dict(
                "path" => paths[j],
                "initial" => round(init_vec[j], sigdigits=5),
                "calibrated" => val_rounded,
                "min" => lb[j],
                "max" => ub[j]
            ))
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "initial_metrics" => init_metrics,
            "best_metrics" => metrics_pop[best_idx],
            "fitted" => fitted_summary,
            "best_parameters" => best_params,
            "history" => history
        )
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

# =========================================================================
# 3. GLOBAL SENSITIVITY ANALYSIS (SOBOL S1/ST & MORRIS SCREENING)
# =========================================================================
@post "/api/sensitivity" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)

        sim_start_str = haskey(payload, :sim_start) ? string(payload.sim_start) : ""
        sim_end_str = haskey(payload, :sim_end) ? string(payload.sim_end) : ""
        meteo_df = prepare_meteo_df(payload.weather, sim_start_str, sim_end_str)

        target_scale = string(payload.target_scale)
        target_var = string(payload.target_variable)
        target_stat = haskey(payload, :target_stat) ? string(payload.target_stat) : "last"
        n_base = clamp(Int(get(payload, :n_samples, 16)), 8, 64)

        specs = collect(payload.param_specs)
        length(specs) < 2 && error("Select at least 2 parameters for global sensitivity analysis.")
        k = length(specs)
        paths = [string(s.path) for s in specs]
        lb = [Float64(s.min) for s in specs]
        ub = [Float64(s.max) for s in specs]

        vars_dict = Dict{Symbol,Tuple}(Symbol(target_scale) => (Symbol(target_var),))

        function eval_scalar(vec::Vector{Float64})
            p_try = deepcopy(base_params)
            for j in 1:k
                set_nested_param!(p_try, paths[j], vec[j])
            end
            res = run_xpalm_core(p_try, meteo_df, vars_dict)
            kpis = compute_kpis(res)
            v = get(get(get(kpis, target_scale, Dict()), target_var, Dict()), target_stat, NaN)
            return v === nothing ? NaN : Float64(v)
        end

        rng = MersenneTwister(123)
        A = [lb .+ rand(rng, k) .* (ub .- lb) for _ in 1:n_base]
        B = [lb .+ rand(rng, k) .* (ub .- lb) for _ in 1:n_base]

        # Saltelli design: A (n_base), B (n_base), and k cross-matrices AB_i (k * n_base)
        total_runs = n_base * (k + 2)
        design_vecs = Vector{Vector{Float64}}(undef, total_runs)
        for i in 1:n_base
            design_vecs[i] = A[i]
            design_vecs[n_base + i] = B[i]
            for j in 1:k
                ab = copy(A[i])
                ab[j] = B[i][j]
                design_vecs[(1 + j) * n_base + i] = ab
            end
        end

        y_all = fill(NaN, total_runs)
        Threads.@threads for idx in 1:total_runs
            y_all[idx] = eval_scalar(design_vecs[idx])
        end

        yA = y_all[1:n_base]
        yB = y_all[(n_base+1):(2*n_base)]
        y_combined = filter(isfinite, vcat(yA, yB))
        var_y = length(y_combined) > 1 ? var(y_combined) : 1.0
        var_y = var_y > 0 ? var_y : 1.0

        indices = Dict{String,Any}[]
        for j in 1:k
            yAB = y_all[((1 + j) * n_base + 1):((2 + j) * n_base)]
            valid_idx = [i for i in 1:n_base if isfinite(yA[i]) && isfinite(yB[i]) && isfinite(yAB[i])]
            if isempty(valid_idx)
                push!(indices, Dict("parameter" => split(paths[j], ".")[end], "path" => paths[j], "S1" => 0.0, "ST" => 0.0, "interaction" => 0.0, "mu_star" => 0.0))
                continue
            end
            # Jansen estimators for S1 and ST
            s1_raw = 1.0 - mean([(yB[i] - yAB[i])^2 for i in valid_idx]) / (2.0 * var_y)
            st_raw = mean([(yA[i] - yAB[i])^2 for i in valid_idx]) / (2.0 * var_y)
            s1 = clamp(s1_raw, 0.0, 1.0)
            st = clamp(max(st_raw, s1), 0.0, 1.0)
            inter = max(0.0, st - s1)

            # Morris-style standardized elementary effect
            ee = [abs(yAB[i] - yA[i]) / max(1e-9, abs(B[i][j] - A[i][j]) / (ub[j] - lb[j])) for i in valid_idx]
            mu_star = mean(ee)

            push!(indices, Dict(
                "parameter" => split(paths[j], ".")[end],
                "path" => paths[j],
                "S1" => round(s1, digits=4),
                "ST" => round(st, digits=4),
                "interaction" => round(inter, digits=4),
                "mu_star" => round(mu_star, digits=4)
            ))
        end

        sort!(indices, by=x -> x["ST"], rev=true)

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "total_runs" => total_runs,
            "indices" => indices
        )
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

# =========================================================================
# 4. ESTATE-WIDE MULTI-BLOCK BATCH ROLLUP
# =========================================================================
@post "/api/batch-blocks" function(req::HTTP.Request)
    try
        t0 = time()
        payload = JSON3.read(read_body(req))
        template_params = YAML.load_file(DEFAULT_PARAM_PATH; dicttype=Dict{String,Any})
        base_params = coerce_params(payload.parameters, template_params)
        base_meteo = prepare_meteo_df(payload.weather, "", "")

        db = load_db()
        blocks = get(db, "blocks", Any[])
        isempty(blocks) && error("No blocks in library.")

        vars_dict = Dict{Symbol,Tuple}(
            :Scene => (:lai,),
            :Plant => (:biomass_bunch_harvested, :leaf_area),
            :Soil => (:ftsw,)
        )

        n_b = length(blocks)
        rollup = Vector{Dict{String,Any}}(undef, n_b)

        Threads.@threads for i in 1:n_b
            b = blocks[i]
            p_b = deepcopy(base_params)
            lat = Float64(get(b, "latitude", 0.5))
            alt = Float64(get(b, "altitude", 50.0))
            set_nested_param!(p_b, "LATITUDE", lat)
            set_nested_param!(p_b, "ALTITUDE", alt)

            s_start = string(get(b, "sim_start", ""))
            s_end = string(get(b, "sim_end", ""))
            m_b = copy(base_meteo)
            if !isempty(s_start)
                d1 = Date(first(s_start, 10))
                filter!(r -> r.date >= d1, m_b)
            end
            if !isempty(s_end)
                d2 = Date(first(s_end, 10))
                filter!(r -> r.date <= d2, m_b)
            end
            if nrow(m_b) == 0
                m_b = copy(base_meteo)
            end
            m_b.timestep .= 1:nrow(m_b)
            Weather(m_b)

            res = run_xpalm_core(p_b, m_b, vars_dict)
            kpis = compute_kpis(res)

            area_ha = Float64(get(b, "area_ha", 1.0))
            density = Float64(get(b, "density_palms_ha", 136))
            bunch_per_palm = get(get(get(kpis, "Plant", Dict()), "biomass_bunch_harvested", Dict()), "last", 0.0)
            bunch_val = bunch_per_palm === nothing ? 0.0 : Float64(bunch_per_palm)
            total_block_biomass = bunch_val * density * area_ha

            rollup[i] = Dict{String,Any}(
                "block_id" => string(b["id"]),
                "estate" => string(get(b, "estate", "")),
                "code" => string(get(b, "code", "")),
                "name" => string(get(b, "name", "")),
                "cultivar" => string(get(b, "cultivar", "")),
                "area_ha" => area_ha,
                "density" => density,
                "sim_days" => nrow(m_b),
                "max_lai" => get(get(get(kpis, "Scene", Dict()), "lai", Dict()), "max", nothing),
                "min_ftsw" => get(get(get(kpis, "Soil", Dict()), "ftsw", Dict()), "min", nothing),
                "bunch_per_palm" => round(bunch_val, digits=3),
                "estate_weighted_bunch" => round(total_block_biomass, digits=1)
            )
        end

        return Dict(
            "status" => "ok",
            "elapsed_sec" => round(time() - t0, digits=2),
            "rollup" => rollup
        )
    catch err
        return HTTP.Response(400, ["Content-Type" => "application/json"], JSON3.write(Dict("status" => "error", "message" => sprint(showerror, err))))
    end
end

port = length(ARGS) >= 1 ? parse(Int, ARGS[1]) : 8088
println("XPalm Studio listening on port ", port)
flush(stdout)
serve(host="100.118.172.58", port=port, docs=false)
