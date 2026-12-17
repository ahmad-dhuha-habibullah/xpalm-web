using Pkg
Pkg.activate(@__DIR__)
Pkg.add("PackageCompiler")

using PackageCompiler

out_dir = joinpath(@__DIR__, "build", "xpalm-server")
mkpath(dirname(out_dir))

create_app(
    @__DIR__,
    out_dir;
    executables = ["xpalm-server" => "julia_main"],
    include_lazy_artifacts = true,
    incremental = true,
    compress_sysimage = true,
    force = true,
)

# Copy server.jl and initial data/ alongside the compiled bundle
cp(joinpath(@__DIR__, "server.jl"), joinpath(out_dir, "server.jl"); force=true)
if isdir(joinpath(@__DIR__, "data"))
    cp(joinpath(@__DIR__, "data"), joinpath(out_dir, "data"); force=true)
end
