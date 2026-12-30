using HaulScout.Api.Controllers;
using HaulScout.Api.Services;
using HaulScout.Application.Security;
using HaulScout.Infrastructure.Persistence;

namespace HaulScout.Tests;

/// <summary>The lots controller wired the way DI wires it.</summary>
internal static class AcquisitionLotsControllerFactory
{
    public static AcquisitionLotsController Create(HaulScoutDbContext db, ICurrentUserContext currentUser) =>
        new(new AcquisitionLotQueryService(db, currentUser), new AcquisitionLotWorkflowService(db, currentUser));
}
